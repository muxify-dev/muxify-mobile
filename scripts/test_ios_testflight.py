"""Tests of scripts/ios-testflight and scripts/ios-scripts: python3 -I -m unittest discover -s scripts -p 'test_*.py'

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
prev=; archive=; options=; version=; build=
for a in "$@"; do
  [ "$prev" = -archivePath ] && archive=$a
  [ "$prev" = -exportOptionsPlist ] && options=$a
  case $a in MARKETING_VERSION=*) version=${a#*=} ;; CURRENT_PROJECT_VERSION=*) build=${a#*=} ;; esac
  prev=$a
done
case " $* " in
  *" -exportArchive "*) cp "$options" "$FAKE/options.plist"; exit "${FAKE_EXPORT_EXIT:-0}" ;;
esac
[ "${FAKE_ARCHIVE_EXIT:-0}" = 0 ] || exit "$FAKE_ARCHIVE_EXIT"
app="$archive/Products/Applications/My App.app"
mkdir -p "$app/PlugIns/keyboard.appex"
info() {
  plutil -create xml1 "$1/Info.plist"
  plutil -insert CFBundleShortVersionString -string "$2" "$1/Info.plist"
  plutil -insert CFBundleVersion -string "$3" "$1/Info.plist"
}
info "$app" "$version" "$build"
info "$app/PlugIns/keyboard.appex" "$version" "${FAKE_EXTENSION_BUILD:-$build}"
'''


def git(folder, *args):
    subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false',
                    '-c', 'core.hooksPath=/dev/null', *args], cwd=folder, check=True, capture_output=True)


@unittest.skipUnless(sys.platform == 'darwin', 'plutil is a macOS program')
class IosTestflightTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        self.repo, self.fake = self.root/'repo', self.root/'fake'
        (self.repo/'scripts').mkdir(parents=True)
        (self.fake/'bin').mkdir(parents=True)
        shutil.copy(SCRIPTS/'ios-testflight', self.repo/'scripts'/'ios-testflight')
        (self.fake/'bin'/'xcodebuild').write_text(FAKE_XCODEBUILD)
        (self.fake/'bin'/'xcodebuild').chmod(0o755)
        git(self.repo, 'init', '-q')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-qm', 'one')
        git(self.repo, 'commit', '-qm', 'two', '--allow-empty')

    def run_script(self, *args, cwd=None, **settings):
        env = {k: v for k, v in os.environ.items() if k not in ('VERSION', 'UPLOAD', 'TEAM', 'IOS_PREPARE')}
        env.update(PATH=f'{self.fake/"bin"}:{env["PATH"]}', FAKE=str(self.fake), VERSION='0.0.1',
                   IOS_PROJECT='app/My App.xcodeproj', IOS_WORKSPACE='', IOS_SCHEME='app')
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
        for settings in ({'VERSION': ''}, {'VERSION': '0.01'}, {'VERSION': '0.0.01'}, {'VERSION': '1.0'},
                         {'VERSION': 'v1.0.0'}, {'UPLOAD': 'no'}, {'IOS_SCHEME': ''}, {'IOS_PROJECT': ''},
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

    def test_a_failed_archive_or_upload_keeps_its_status(self):
        self.assertEqual(self.run_script(FAKE_ARCHIVE_EXIT='65').returncode, 65)
        self.assertEqual(len(self.calls()), 1)
        result = self.run_script(FAKE_EXPORT_EXIT='70')
        self.assertEqual(result.returncode, 70)
        self.assertIn('sign in again', result.stderr)
        self.assertNotIn('Uploaded', result.stderr)


class IosScriptsTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        self.originals, self.copies = self.root/'mobile'/'scripts', self.root/'other'/'scripts'
        self.originals.mkdir(parents=True)
        self.copies.mkdir(parents=True)
        for name in ('ios-install', 'ios-install.mk', 'ios-testflight', 'ios-testflight.mk', 'ios-scripts'):
            shutil.copy(SCRIPTS/name, self.originals/name)
        git(self.originals.parent, 'init', '-q')
        git(self.originals.parent, 'add', '.')
        git(self.originals.parent, 'commit', '-qm', 'one')
        shutil.copy(SCRIPTS/'ios-scripts', self.copies/'ios-scripts')
        for name in ('ios-testflight', 'ios-testflight.mk'):
            (self.copies/name).touch()

    def run_script(self, *args, source=None):
        return subprocess.run([str(self.copies/'ios-scripts'), *args], capture_output=True, text=True, timeout=30,
                              env={**os.environ, 'IOS_SCRIPTS_FROM': str(source or self.originals)})

    def test_update_fills_the_files_that_the_repo_has_and_then_check_passes(self):
        self.assertEqual(self.run_script('check').returncode, 1)
        result = self.run_script('update')
        self.assertEqual(result.returncode, 0, result.stderr)
        copy = (self.copies/'ios-testflight').read_text().splitlines()
        original = (self.originals/'ios-testflight').read_text().splitlines()
        self.assertRegex(copy[1], r'^# ios-testflight 1 - a copy of muxify-dev/muxify-mobile scripts/ios-testflight '
                                  r'@ [0-9a-f]{7}; ')
        self.assertEqual(copy[2:], original[2:])
        self.assertTrue(os.access(self.copies/'ios-testflight', os.X_OK))
        self.assertFalse((self.copies/'ios-install').exists())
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
