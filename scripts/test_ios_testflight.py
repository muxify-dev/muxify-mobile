"""Tests of scripts/ios-testflight and scripts/shared-scripts: python3 -I -m unittest discover -s scripts -p 'test_*.py'

Each test runs the real script in a small git repository with a fake xcodebuild first on PATH. The fake writes each
call to a log and makes an archive with the numbers it got, so a test asserts what would go to Apple.
"""

import datetime
import os
import pathlib
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parent

FAKE_XCODEBUILD = r'''#!/bin/bash
echo "xcodebuild $*" >>"$FAKE/calls"
prev=; archive=; options=; out=; version=; build=
for a in "$@"; do
  [ "$prev" = -archivePath ] && archive=$a
  [ "$prev" = -exportOptionsPlist ] && options=$a
  [ "$prev" = -exportPath ] && out=$a
  case $a in MARKETING_VERSION=*) version=${a#*=} ;; CURRENT_PROJECT_VERSION=*) build=${a#*=} ;; esac
  prev=$a
done
case " $* " in
  *" -exportArchive "*)
    cp "$options" "$FAKE/options.plist"
    [ "${FAKE_EXPORT_EXIT:-0}" = 0 ] || exit "$FAKE_EXPORT_EXIT"
    [ "$(plutil -extract destination raw -o - "$options")" = upload ] || { mkdir -p "$out" && touch "$out/My App.ipa"; }
    exit ;;
esac
[ "${FAKE_ARCHIVE_EXIT:-0}" = 0 ] || exit "$FAKE_ARCHIVE_EXIT"
app="$archive/Products/Applications/My App.app"
mkdir -p "$app/PlugIns/keyboard.appex"
info() {
  plutil -create xml1 "$1/Info.plist"
  plutil -insert CFBundleShortVersionString -string "$2" "$1/Info.plist"
  plutil -insert CFBundleVersion -string "$3" "$1/Info.plist"
  plutil -insert CFBundleIdentifier -string "$4" "$1/Info.plist"
}
info "$app" "$version" "$build" com.example.my-app
info "$app/PlugIns/keyboard.appex" "$version" "${FAKE_EXTENSION_BUILD:-$build}" com.example.my-app.keyboard
plutil -create xml1 "$archive/Info.plist"
plutil -insert ApplicationProperties -dictionary "$archive/Info.plist"
plutil -insert ApplicationProperties.CFBundleIdentifier -string com.example.my-app "$archive/Info.plist"
'''

FAKE_ASC = r'''#!/bin/bash
echo "asc $*" >>"$FAKE/calls"
exit "${FAKE_ASC_EXIT:-0}"
'''


# No setting of the person who runs the tests counts, such as a hook or a signature on each tag.
GIT_ENV = {'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_AUTHOR_NAME': 't',
           'GIT_AUTHOR_EMAIL': 't@example.com', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@example.com'}


def git(folder, *args):
    subprocess.run(['git', *args], cwd=folder, check=True, capture_output=True, env={**os.environ, **GIT_ENV})


@unittest.skipUnless(sys.platform == 'darwin', 'plutil is a macOS program')
class IosTestflightTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        self.repo, self.fake = self.root/'repo', self.root/'fake'
        (self.repo/'scripts').mkdir(parents=True)
        (self.fake/'bin').mkdir(parents=True)
        shutil.copy(SCRIPTS/'ios-testflight', self.repo/'scripts'/'ios-testflight')
        for name, text in (('xcodebuild', FAKE_XCODEBUILD), ('asc', FAKE_ASC)):
            (self.fake/'bin'/name).write_text(text)
            (self.fake/'bin'/name).chmod(0o755)
        git(self.repo, 'init', '-q')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-qm', 'one')
        git(self.repo, 'commit', '-qm', 'two', '--allow-empty')
        self.origin = self.root/'origin.git'
        git(self.root, 'init', '-q', '--bare', str(self.origin))
        git(self.repo, 'remote', 'add', 'origin', str(self.origin))
        git(self.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main')

    def run_script(self, *args, cwd=None, **settings):
        env = {k: v for k, v in os.environ.items() if k not in ('VERSION', 'NEXT', 'UPLOAD', 'TEAM', 'RISKS', 'LANDING', 'IOS_PREPARE',
                                                                'IOS_TESTFLIGHT_UPLOAD', 'IOS_TESTFLIGHT_RUN')}
        env.update(PATH=f'{self.fake/"bin"}:{env["PATH"]}', FAKE=str(self.fake), HOME=str(self.root),
                   IOS_PROJECT='app/My App.xcodeproj', IOS_WORKSPACE='', IOS_SCHEME='app')
        env.update(GIT_ENV)
        env.update(settings)
        return subprocess.run([str((cwd or self.repo)/'scripts'/'ios-testflight'), *args], env=env,
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)

    def calls(self):
        path = self.fake/'calls'
        return path.read_text().splitlines() if path.exists() else []

    def options(self):
        return plistlib.loads((self.fake/'options.plist').read_bytes())

    def test_it_archives_with_the_commit_count_and_uploads(self):
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        archive, export = self.calls()
        for part in ('-project app/My App.xcodeproj', '-scheme app', '-configuration Release',
                     '-destination generic/platform=iOS', 'MARKETING_VERSION=0.0.1', 'CURRENT_PROJECT_VERSION=2'):
            self.assertIn(part, archive)
        ends = datetime.datetime.now(datetime.timezone.utc).date() + datetime.timedelta(days=90)
        self.assertIn(f'TESTFLIGHT_ENDS={ends}', archive)
        self.assertNotIn('DEVELOPMENT_TEAM', archive)
        self.assertIn('-allowProvisioningUpdates', export)
        self.assertEqual(self.options(), {'method': 'app-store-connect', 'destination': 'upload', 'uploadSymbols': True,
                                          'signingStyle': 'automatic', 'manageAppVersionAndBuildNumber': False})
        self.assertIn('Uploaded app 0.0.1 (2)', result.stderr)

    def test_a_repo_with_the_release_report_uploads_only_after_a_yes(self):
        (self.repo/'scripts/release_risks.py').write_text('import os, sys\nsys.exit(0 if os.environ.get("RISKS") == "seen" else 5)\n')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-qm', 'the report')
        self.assertEqual(self.run_script().returncode, 5)
        self.assertEqual(self.calls(), [])
        seen = self.run_script(RISKS='seen')
        self.assertEqual(seen.returncode, 0, seen.stderr)
        # An export sends nothing to Apple, so it asks nothing.
        self.assertEqual(self.run_script(UPLOAD='0').returncode, 0)

    def test_the_release_report_is_about_the_part_that_the_makefile_names(self):
        (self.repo/'scripts/release_risks.py').write_text('import sys\nprint("risks", sys.argv[1:])\nsys.exit(5)\n')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-qm', 'the report')
        self.assertIn("risks ['--ask']", self.run_script().stdout)
        self.assertIn("risks ['--part', 'my app', '--ask']", self.run_script(IOS_PART='my app').stdout)

    def test_a_landing_uploads_with_no_question_when_the_report_knows_it(self):
        (self.repo/'scripts/release_risks.py').write_text('import sys\nprint("risks", sys.argv[1:])\nsys.exit(0 if sys.argv[1:] == ["--landing", "12"] else 5)\n')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-qm', 'the report')
        self.assertEqual(self.run_script(LANDING='13').returncode, 5)
        self.assertEqual(self.calls(), [])
        landed = self.run_script(LANDING='12')
        self.assertEqual(landed.returncode, 0, landed.stderr)
        self.assertIn('Uploaded app', landed.stderr)
        self.assertIn("risks ['--part', 'my app', '--landing', '12']", self.run_script(LANDING='12', IOS_PART='my app').stdout)

    def test_a_landing_is_the_number_of_a_pull_request(self):
        for wrong in ('#12', 'yes', '0'):
            with self.subTest(wrong):
                self.assertEqual(self.run_script(LANDING=wrong).returncode, 2)
        self.assertEqual(self.calls(), [])

    def test_upload_0_only_exports(self):
        result = self.run_script(UPLOAD='0')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.options()['destination'], 'export')
        self.assertIn('-exportPath build/ios-testflight/app-0.0.1-2', self.calls()[1])
        self.assertIn('Nothing was uploaded', result.stderr)

    def test_a_workspace_and_a_team_reach_both_steps(self):
        result = self.run_script(IOS_PROJECT='', IOS_WORKSPACE='ios/a.xcworkspace', TEAM='ABCDE12345')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('-workspace ios/a.xcworkspace', self.calls()[0])
        self.assertIn('DEVELOPMENT_TEAM=ABCDE12345', self.calls()[0])
        self.assertEqual(self.options()['teamID'], 'ABCDE12345')

    def test_a_wrong_setting_stops_before_the_build(self):
        for settings in ({'VERSION': '0.0.2'}, {'UPLOAD': 'no'}, {'IOS_SCHEME': ''}, {'IOS_PROJECT': ''},
                         {'IOS_WORKSPACE': 'a.xcworkspace'}):
            with self.subTest(settings=settings):
                self.assertEqual(self.run_script(**settings).returncode, 2)
        self.assertEqual(self.run_script('--upload').returncode, 2)
        self.assertEqual(self.calls(), [])

    def test_a_tree_with_changes_stops_before_the_build_and_names_them(self):
        (self.repo/'new.txt').write_text('x')
        result = self.run_script()
        self.assertEqual(result.returncode, 3)
        self.assertIn('new.txt', result.stderr)
        self.assertEqual(self.calls(), [])

    def test_a_clone_without_all_commits_cannot_count_them(self):
        shallow = self.root/'shallow'
        git(self.root, 'clone', '-q', '--depth', '1', self.repo.as_uri(), str(shallow))
        self.assertEqual(self.run_script(cwd=shallow).returncode, 3)
        self.assertEqual(self.calls(), [])

    def test_a_prepare_step_that_fails_or_changes_the_tree_stops_the_build(self):
        self.assertEqual(self.run_script(IOS_PREPARE='exit 7').returncode, 7)
        self.assertEqual(self.run_script(IOS_PREPARE='touch made-by-prepare').returncode, 3)
        self.assertEqual(self.calls(), [])

    def test_an_extension_with_another_build_number_is_not_uploaded(self):
        result = self.run_script(FAKE_EXTENSION_BUILD='1')
        self.assertEqual(result.returncode, 4)
        self.assertIn('keyboard.appex is 0.0.1 (1), and not 0.0.1 (2)', result.stderr)
        self.assertEqual(len(self.calls()), 1)

    def commit(self, push=True):
        git(self.repo, 'commit', '-qm', 'more', '--allow-empty')
        if push:
            git(self.repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main')

    def uploaded(self, cwd=None):
        result = self.run_script(cwd=cwd)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stderr.split('Uploaded app ')[1].split('. ')[0]

    def cut(self, **settings):
        return self.run_script('cut', **settings)

    def closed(self):
        return subprocess.run(['git', 'tag'], cwd=self.origin, capture_output=True, text=True).stdout.split()

    def test_the_version_stays_until_a_cut_and_only_the_build_number_grows(self):
        self.assertEqual(self.uploaded(), '0.0.1 (2)')
        self.commit()
        self.assertEqual(self.uploaded(), '0.0.1 (3)')
        result = self.cut()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('The next upload is 0.0.2.', result.stderr)
        self.assertEqual(self.closed(), ['ios/0.0.1'])
        self.assertEqual(self.uploaded(), '0.0.2 (3)')

    def test_the_newest_cut_counts_as_numbers_and_other_tags_do_not_count(self):
        for tag in ('ios/0.0.9', 'ios/0.0.10', 'ios/9.0', 'ios/beta', 'v7.0.0'):
            git(self.origin, 'tag', tag, 'main')
        self.assertEqual(self.uploaded(), '0.0.11 (2)')

    def test_next_chooses_the_version_after_the_cut(self):
        self.assertEqual(self.cut(NEXT='0.1.0').returncode, 0)
        self.assertEqual(self.uploaded(), '0.1.0 (2)')
        self.commit()
        self.assertEqual(self.cut().returncode, 0)
        self.assertEqual(self.closed(), ['ios/0.0.1', 'ios/0.1.0'])
        self.assertEqual(self.uploaded(), '0.1.1 (3)')

    def test_a_wrong_next_closes_nothing(self):
        for value in ('0.1', 'v0.1.0', '0.01.0', '0.0.1', '0.0.0'):
            with self.subTest(next=value):
                self.assertEqual(self.cut(NEXT=value).returncode, 2)
        self.assertEqual(self.closed(), [])

    def test_a_second_cut_at_the_same_commit_needs_next(self):
        self.cut()
        self.assertEqual(self.cut().returncode, 3)
        self.assertEqual(self.closed(), ['ios/0.0.1'])
        self.assertEqual(self.cut(NEXT='1.0.0').returncode, 0)
        self.assertEqual(self.uploaded(), '1.0.0 (2)')

    def test_a_commit_that_is_not_on_origin_is_not_sent_with_the_tag(self):
        self.commit(push=False)
        result = self.cut()
        self.assertEqual(result.returncode, 3)
        self.assertIn('Push it first', result.stderr)
        self.assertEqual(self.closed(), [])

    def test_only_the_tags_of_origin_count(self):
        git(self.repo, 'tag', 'ios/5.0.0')
        git(self.origin, 'tag', 'ios/0.0.3', 'main')
        self.assertEqual(self.uploaded(), '0.0.4 (2)')
        git(self.origin, 'tag', '-d', 'ios/0.0.3')
        self.assertEqual(self.uploaded(), '0.0.1 (2)')

    def test_with_no_origin_nothing_is_built_or_closed(self):
        self.origin.rename(self.root/'gone.git')
        self.assertEqual(self.run_script().returncode, 3)
        self.assertEqual(self.cut().returncode, 3)
        self.assertEqual(self.calls(), [])

    def test_a_tag_that_origin_refuses_leaves_the_version_open(self):
        hook = self.origin/'hooks'/'pre-receive'
        hook.parent.mkdir(exist_ok=True)
        hook.write_text('#!/bin/sh\nexit 1\n')
        hook.chmod(0o755)
        self.assertEqual(self.cut().returncode, 3)
        hook.unlink()
        self.assertEqual(self.uploaded(), '0.0.1 (2)')
        self.assertEqual(self.cut().returncode, 0)

    def test_a_failed_archive_or_upload_keeps_its_status(self):
        self.assertEqual(self.run_script(FAKE_ARCHIVE_EXIT='65').returncode, 65)
        self.assertEqual(len(self.calls()), 1)
        result = self.run_script(FAKE_EXPORT_EXIT='70')
        self.assertEqual(result.returncode, 70)
        self.assertIn('sign in again', result.stderr)
        self.assertNotIn('Uploaded', result.stderr)


    def profile(self, app_id, uuid, days=300, made=0, old_folder=False, team='ABCDE12345', **fields):
        """Installs a profile as Apple makes it: a property list in a signed message."""
        now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None, microsecond=0)
        plist = {'UUID': uuid, 'CreationDate': now + datetime.timedelta(minutes=made),
                 'ExpirationDate': now + datetime.timedelta(days=days),
                 'Entitlements': {'application-identifier': f'{team}.{app_id}'}, **fields}
        key, cert, source = self.root/'key.pem', self.root/'cert.pem', self.root/'profile.plist'
        if not cert.exists():
            subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=t', '-keyout',
                            str(key), '-out', str(cert)], check=True, capture_output=True)
        source.write_bytes(plistlib.dumps(plist))
        folder = self.root/'Library'/('MobileDevice' if old_folder else 'Developer/Xcode/UserData')
        folder = folder/'Provisioning Profiles'
        folder.mkdir(parents=True, exist_ok=True)
        subprocess.run(['openssl', 'smime', '-sign', '-nodetach', '-binary', '-outform', 'DER', '-signer', str(cert),
                        '-inkey', str(key), '-in', str(source), '-out', str(folder/f'{uuid}.mobileprovision')],
                       check=True, capture_output=True)

    def run_asc(self, **settings):
        return self.run_script(IOS_TESTFLIGHT_UPLOAD='asc', **settings)

    def test_asc_signs_each_part_with_its_own_profile_and_uploads_the_ipa(self):
        self.profile('com.example.my-app', 'U-APP')
        self.profile('com.example.my-app.keyboard', 'U-KEYBOARD', old_folder=True)
        result = self.run_asc()
        self.assertEqual(result.returncode, 0, result.stderr)
        archive, export, upload = self.calls()
        for part in ('CODE_SIGN_STYLE=Manual', 'CODE_SIGN_IDENTITY=Apple Distribution',
                     'IOS_PROFILE_com_example_my_app=U-APP', 'IOS_PROFILE_com_example_my_app_keyboard=U-KEYBOARD'):
            self.assertIn(part, archive)
        self.assertNotIn('-allowProvisioningUpdates', archive + export)
        self.assertEqual(self.options(), {
            'method': 'app-store-connect', 'destination': 'export', 'uploadSymbols': True, 'signingStyle': 'manual',
            'manageAppVersionAndBuildNumber': False, 'signingCertificate': 'Apple Distribution',
            'provisioningProfiles': {'com.example.my-app': 'U-APP', 'com.example.my-app.keyboard': 'U-KEYBOARD'}})
        self.assertIn('--app com.example.my-app --ipa build/ios-testflight/app-0.0.1-2/My App.ipa --if-exists skip',
                      upload)
        self.assertIn('Uploaded app 0.0.1 (2)', result.stderr)

    def test_asc_takes_the_newest_app_store_profile_that_is_still_good(self):
        self.profile('com.example.my-app.keyboard', 'U-KEYBOARD')
        self.profile('com.example.my-app', 'U-OLD', made=-5)
        self.profile('com.example.my-app', 'U-GOOD')
        self.profile('com.example.my-app', 'U-ENDED', days=-1, made=1)
        self.profile('com.example.my-app', 'U-XCODE', made=2, IsXcodeManaged=True)
        self.profile('com.example.my-app', 'U-DEVICES', made=3, ProvisionedDevices=['a'])
        self.profile('com.example.my-app', 'U-COMPANY', made=4, ProvisionsAllDevices=True)
        self.assertEqual(self.run_asc(UPLOAD='0').returncode, 0)
        self.assertEqual(self.options()['provisioningProfiles']['com.example.my-app'], 'U-GOOD')
        self.assertEqual(len(self.calls()), 2)

    def test_asc_takes_the_team_of_the_profiles_for_the_packages(self):
        self.profile('com.example.my-app', 'U-APP')
        self.profile('com.example.my-app.keyboard', 'U-KEYBOARD')
        self.assertEqual(self.run_asc(UPLOAD='0').returncode, 0)
        self.assertIn('DEVELOPMENT_TEAM=ABCDE12345', self.calls()[0])
        shutil.rmtree(self.repo/'build')
        self.profile('com.example.other', 'U-OTHER', team='ZZZZZ12345')
        self.assertEqual(self.run_asc(UPLOAD='0').returncode, 0)
        self.assertNotIn('DEVELOPMENT_TEAM', self.calls()[2])
        shutil.rmtree(self.repo/'build')
        self.assertEqual(self.run_asc(UPLOAD='0', TEAM='ABCDE12345').returncode, 0)
        self.assertEqual(self.calls()[4].count('DEVELOPMENT_TEAM=ABCDE12345'), 1)

    def test_asc_names_the_part_that_has_no_profile(self):
        result = self.run_asc()
        self.assertEqual(result.returncode, 2)
        self.assertIn('no App Store profile', result.stderr)
        self.assertEqual(self.calls(), [])
        self.profile('com.example.my-app', 'U-APP')
        self.assertEqual(self.run_asc(TEAM='ZZZZZ12345').returncode, 2)
        result = self.run_asc()
        self.assertEqual(result.returncode, 2)
        self.assertIn('no App Store profile for com.example.my-app.keyboard', result.stderr)
        self.assertEqual(len(self.calls()), 1)
        result = self.run_asc(FAKE_ARCHIVE_EXIT='65')
        self.assertEqual(result.returncode, 65)
        self.assertIn('App Store profiles for: com.example.my-app', result.stderr)
        self.assertEqual(self.closed(), [])

    def test_a_failed_asc_upload_keeps_its_status(self):
        self.profile('com.example.my-app', 'U-APP')
        self.profile('com.example.my-app.keyboard', 'U-KEYBOARD')
        result = self.run_asc(FAKE_ASC_EXIT='3')
        self.assertEqual(result.returncode, 3)
        self.assertNotIn('Uploaded', result.stderr)

    def test_an_unknown_way_stops_before_the_build(self):
        self.assertEqual(self.run_script(IOS_TESTFLIGHT_UPLOAD='altool').returncode, 2)
        self.assertEqual(self.calls(), [])

    def test_make_starts_the_script_through_the_program_of_the_computer(self):
        shutil.copy(SCRIPTS/'ios-testflight.mk', self.repo/'scripts')
        (self.repo/'Makefile').write_text('IOS_PROJECT := a.xcodeproj\nIOS_SCHEME := app\n'
                                          'include scripts/ios-testflight.mk\n')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-qm', 'make')
        run = self.fake/'bin'/'run-it'
        run.write_text('#!/bin/bash\necho "run-it $*" >>"$FAKE/calls"\nexec "$@"\n')
        run.chmod(0o755)
        env = {**os.environ, **GIT_ENV, 'PATH': f'{self.fake/"bin"}:{os.environ["PATH"]}', 'FAKE': str(self.fake),
               'HOME': str(self.root), 'IOS_TESTFLIGHT_UPLOAD': 'xcode'}
        for program, first in (('run-it', 'run-it scripts/ios-testflight'), ('', 'xcodebuild ')):
            (self.fake/'calls').unlink(missing_ok=True)
            result = subprocess.run(['make', 'testflight'], cwd=self.repo, capture_output=True, text=True, timeout=30,
                                    env={**env, 'IOS_TESTFLIGHT_RUN': program})
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(self.calls()[0].startswith(first), self.calls())
        refused = subprocess.run(['make', 'testflight', 'LANDING=no'], cwd=self.repo, capture_output=True, text=True, timeout=30,
                                 env={**env, 'IOS_TESTFLIGHT_RUN': ''})
        self.assertIn('LANDING is the number of a pull request', refused.stderr)


class IosScriptsTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        self.originals, self.copies = self.root/'mobile'/'scripts', self.root/'other'/'scripts'
        self.originals.mkdir(parents=True)
        self.copies.mkdir(parents=True)
        for name in ('ios-install', 'ios-install.mk', 'ios-testflight', 'ios-testflight.mk', 'local_check.py',
                     'shared-scripts'):
            shutil.copy(SCRIPTS/name, self.originals/name)
        for name in 'good_to_ship.py', 'ship_parts.py':
            shutil.copy(SCRIPTS/name, self.originals/name)
        shutil.copytree(SCRIPTS.parent/'.agents', self.originals.parent/'.agents')
        git(self.originals.parent, 'init', '-q')
        git(self.originals.parent, 'add', '.')
        git(self.originals.parent, 'commit', '-qm', 'one')
        shutil.copy(SCRIPTS/'shared-scripts', self.copies/'shared-scripts')
        for name in ('ios-testflight', 'ios-testflight.mk'):
            (self.copies/name).touch()
        self.makefile = self.copies.parent/'Makefile'
        self.makefile.write_text('include scripts/ios-install.mk\ninclude scripts/ios-testflight.mk\n')

    def run_script(self, *args, source=None):
        return subprocess.run([str(self.copies/'shared-scripts'), *args], capture_output=True, text=True, timeout=30,
                              env={**os.environ, 'SHARED_SCRIPTS_FROM': str(source or self.originals)})

    def test_update_fills_and_adds_every_file_and_then_check_passes(self):
        result = self.run_script('check')
        self.assertEqual(result.returncode, 1)
        self.assertIn('ios-install is missing', result.stderr)
        self.assertFalse((self.copies/'ios-install').exists())
        result = self.run_script('update')
        self.assertEqual(result.returncode, 0, result.stderr)
        copy = (self.copies/'ios-testflight').read_text().splitlines()
        original = (self.originals/'ios-testflight').read_text().splitlines()
        self.assertRegex(copy[1], r'^# ios-testflight 7 - a copy of muxify-dev/muxify-mobile scripts/ios-testflight '
                                  r'@ [0-9a-f]{7}; ')
        self.assertEqual(copy[2:], original[2:])
        self.assertTrue(os.access(self.copies/'ios-testflight', os.X_OK))
        self.assertTrue(os.access(self.copies/'ios-install', os.X_OK))
        self.assertEqual(self.run_script('check').returncode, 0)

    def test_a_file_that_the_makefile_does_not_include_fails_the_check(self):
        self.makefile.write_text('include scripts/ios-testflight.mk\n')
        line = 'The Makefile does not have this line yet: include scripts/ios-install.mk'
        result = self.run_script('update')
        self.assertEqual(result.returncode, 0)
        self.assertIn(line, result.stderr)
        self.assertNotIn('scripts/ios-testflight.mk', result.stderr)
        result = self.run_script('check')
        self.assertEqual(result.returncode, 1)
        self.assertIn(line, result.stderr)

    def test_one_update_adds_a_file_that_only_the_newest_shared_scripts_knows(self):
        newest = self.originals/'shared-scripts'
        newest.write_text(newest.read_text().replace('FILES=(', 'FILES=(ios-new '))
        (self.originals/'ios-new').write_text('#!/bin/bash\n# ios-new 1 - the original\n')
        result = self.run_script('update')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.copies/'ios-new').exists())
        self.assertEqual(self.run_script('check').returncode, 0)

    def test_a_repo_can_take_only_the_files_that_it_names(self):
        for name in ('ios-testflight', 'ios-testflight.mk'):
            (self.copies/name).unlink()
        self.makefile.write_text('')
        newest = self.originals/'shared-scripts'
        newest.write_text(newest.read_text() + '# newer\n')
        self.assertEqual(self.run_script('check', 'local_check.py').returncode, 1)
        result = self.run_script('update', 'local_check.py')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sorted(path.name for path in self.copies.iterdir()), ['local_check.py', 'shared-scripts'])
        self.assertRegex((self.copies/'local_check.py').read_text().splitlines()[1],
                         r'^# local_check.py 4 - a copy of muxify-dev/muxify-mobile scripts/local_check.py @ [0-9a-f]{7}; ')
        self.assertTrue(os.access(self.copies/'local_check.py', os.X_OK))
        self.assertEqual(self.run_script('check', 'local_check.py').returncode, 0)
        result = self.run_script('update', 'local_chek.py')
        self.assertEqual(result.returncode, 2)
        self.assertIn('no shared file local_chek.py', result.stderr)

    def test_a_repo_with_no_ios_app_is_not_asked_for_the_ios_scripts(self):
        for name in ('ios-testflight', 'ios-testflight.mk'):
            (self.copies/name).unlink()
        self.makefile.write_text('')
        self.assertIn('ios-install is missing', self.run_script('check').stderr)
        self.assertEqual(self.run_script('update', 'local_check.py').returncode, 0)
        (self.copies/'local_check.py').write_text('#!/usr/bin/env python3\n# local_check.py 1 - a copy\n')
        self.assertEqual(self.run_script('update').returncode, 0)
        self.assertEqual(sorted(path.name for path in self.copies.iterdir()), ['local_check.py', 'shared-scripts'])
        self.assertEqual(self.run_script('check').returncode, 0)

    def test_a_repo_gets_green_main_only_by_name_and_then_keeps_it_up_to_date(self):
        repo = self.copies.parent
        self.assertEqual(self.run_script('update').returncode, 0)
        self.assertFalse((repo/'.agents').exists())
        self.assertFalse((self.copies/'good_to_ship.py').exists())

        result = self.run_script('update', 'good_to_ship.py', 'green-main')
        self.assertEqual(result.returncode, 0, result.stderr)
        copy = (repo/'.claude/skills/green-main/SKILL.md').read_text().splitlines()
        original = (self.originals.parent/'.agents/skills/green-main/SKILL.md').read_text().splitlines()
        self.assertRegex(copy[1], r'^# green-main \d+ - a copy of muxify-dev/muxify-mobile .agents/skills/green-main/SKILL.md '
                                  r'@ [0-9a-f]{7}; ')
        self.assertEqual(copy[:1] + copy[2:], original[:1] + original[2:])
        self.assertTrue((repo/'.agents/skills/green-main/agents/openai.yaml').exists())
        self.assertFalse((repo/'.agents/skills/land-on-main').exists())
        self.assertEqual(self.run_script('check').returncode, 0)

        (repo/'.agents/skills/green-main/agents/openai.yaml').unlink()
        (repo/'.claude/skills/green-main').unlink()
        result = self.run_script('check')
        self.assertEqual(result.returncode, 1)
        self.assertIn('green-main/agents/openai.yaml is missing', result.stderr)
        self.assertIn('The link .claude/skills/green-main is missing', result.stderr)
        self.assertEqual(self.run_script('update').returncode, 0)
        self.assertEqual(self.run_script('check').returncode, 0)

    def test_a_copy_of_good_to_ship_gets_the_file_that_it_needs_also_when_nobody_names_it(self):
        self.assertEqual(self.run_script('update', 'good_to_ship.py').returncode, 0)
        ran = subprocess.run([sys.executable, '-I', str(self.copies/'good_to_ship.py')], capture_output=True, text=True)
        self.assertIn('last-good', ran.stderr)
        self.assertFalse((self.copies/'__pycache__').exists())
        # A copy from before ship_parts.py.
        (self.copies/'ship_parts.py').unlink()
        self.assertEqual(self.run_script('check').returncode, 1)
        self.assertEqual(self.run_script('update').returncode, 0)
        self.assertTrue((self.copies/'ship_parts.py').exists())
        self.assertEqual(self.run_script('check').returncode, 0)

    def test_check_names_a_changed_copy_and_changes_nothing(self):
        self.run_script('update')
        path = self.copies/'ios-testflight'
        path.write_text(path.read_text() + '# mine\n')
        before = path.read_text()
        result = self.run_script('check')
        self.assertEqual(result.returncode, 1)
        self.assertIn('ios-testflight differs', result.stderr)
        self.assertEqual(path.read_text(), before)

    def test_without_the_originals_nothing_changes(self):
        (self.originals/'ios-testflight.mk').unlink()
        self.assertEqual(self.run_script('update').returncode, 2)
        self.assertEqual((self.copies/'ios-testflight').read_text(), '')
        self.assertEqual(self.run_script('update', source=self.root).returncode, 2)
        self.assertEqual(self.run_script().returncode, 2)


if __name__ == '__main__':
    unittest.main()
