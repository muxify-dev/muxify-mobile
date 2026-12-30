"""Tests of scripts/ios-install: python3 -I -m unittest discover -s scripts -p 'test_*.py'

Each test runs the real script in a copy of scripts/ with a fake xcrun and a fake xcodebuild first on PATH. The fakes
answer from scripts/fixtures/ios-install and write each call to a log, so a test asserts what the script asked
devicectl and xcodebuild to do. The tests of the prompts run the script under a pseudo-terminal and type the answers.
"""

import json
import os
import pathlib
import pty
import select
import shutil
import subprocess
import tempfile
import time
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parent
FIXTURES = SCRIPTS/'fixtures'/'ios-install'
IPHONE, IPAD_MINI, IPAD = '00008150-000A000000000001', '00008132-000B000000000002', '00008132-000C000000000003'
APP = '/repo/build/ios-install/Build/Products/Release-iphoneos/muxify.app'

# The state of a device is the file state/<udid>. A probe moves next/<udid> to state/<udid> after it answers, so a
# test can make a device ready after the first probe. fail-install/<udid> holds how many installs fail first.
FAKE_XCRUN = r'''#!/bin/bash
echo "xcrun $*" >>"$FAKE/calls"
out=; dev=; prev=
for a in "$@"; do
  [ "$prev" = --json-output ] && out=$a
  [ "$prev" = --device ] && dev=$a
  prev=$a
done
case "$2 $3 $4" in
  "list devices "*) cp "$FAKE/devices.json" "$out" ;;
  "device info lockState")
    state=$(cat "$FAKE/state/$dev" 2>/dev/null || echo unreachable)
    [ -f "$FAKE/next/$dev" ] && mv "$FAKE/next/$dev" "$FAKE/state/$dev"
    case $state in
      ready) echo '{"result":{"passcodeRequired":false}}' >"$out" ;;
      locked) echo '{"result":{"passcodeRequired":true}}' >"$out" ;;
      *) echo '{"error":{"code":4016}}' >"$out"; exit 1 ;;
    esac ;;
  "device install app")
    n=$(cat "$FAKE/fail-install/$dev" 2>/dev/null || echo 0)
    if [ "$n" -gt 0 ]; then echo $((n - 1)) >"$FAKE/fail-install/$dev"; echo "The device is locked."; exit 1; fi ;;
esac
exit 0
'''

FAKE_XCODEBUILD = r'''#!/bin/bash
echo "xcodebuild $*" >>"$FAKE/calls"
case " $* " in *" -showBuildSettings "*) cat "$FAKE/build-settings.json"; exit 0 ;; esac
exit "${FAKE_BUILD_EXIT:-0}"
'''


class IosInstallTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        (self.root/'repo'/'scripts').mkdir(parents=True)
        shutil.copy(SCRIPTS/'ios-install', self.root/'repo'/'scripts'/'ios-install')
        self.fake = self.root/'fake'
        for d in ('bin', 'state', 'next', 'fail-install'):
            (self.fake/d).mkdir(parents=True)
        for name in ('devices.json', 'build-settings.json'):
            shutil.copy(FIXTURES/name, self.fake/name)
        for name, body in (('xcrun', FAKE_XCRUN), ('xcodebuild', FAKE_XCODEBUILD)):
            (self.fake/'bin'/name).write_text(body)
            (self.fake/'bin'/name).chmod(0o755)
        self.states(ready=[IPHONE, IPAD_MINI], locked=[IPAD])

    def states(self, ready=(), locked=(), unreachable=(), folder='state'):
        for state, ids in (('ready', ready), ('locked', locked), ('unreachable', unreachable)):
            for udid in ids:
                (self.fake/folder/udid).write_text(state)

    def env(self, **settings):
        env = {k: v for k, v in os.environ.items() if k not in ('DEVICE', 'CONFIG', 'LAUNCH', 'TEAM')}
        env.update(PATH=f'{self.fake/"bin"}:{env["PATH"]}', FAKE=str(self.fake),
                   IOS_WORKSPACE='ios/muxify.xcworkspace', IOS_SCHEME='muxify')
        env.update(settings)
        return env

    def run_script(self, *args, **settings):
        """Without a terminal: stdin is /dev/null."""
        return subprocess.run([str(self.root/'repo'/'scripts'/'ios-install'), *args], env=self.env(**settings),
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)

    def run_in_terminal(self, steps, **settings):
        """Under a pseudo-terminal. Each step is (text to wait for, line to type). Returns (exit status, output)."""
        main, child = pty.openpty()
        proc = subprocess.Popen([str(self.root/'repo'/'scripts'/'ios-install')], env=self.env(**settings),
                                stdin=child, stdout=child, stderr=child, close_fds=True)
        os.close(child)
        # `pending` is the output after the last prompt answered, so the same prompt twice needs two answers.
        output, pending, steps = '', '', list(steps)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if steps and steps[0][0] in pending:
                text, line = steps.pop(0)
                pending = pending[pending.index(text) + len(text):]
                os.write(main, (line + '\n').encode())
            ready, _, _ = select.select([main], [], [], 0.2)
            if ready:
                try:
                    data = os.read(main, 4096)
                except OSError:
                    break
                if not data:
                    break
                text = data.decode(errors='replace')
                output += text
                pending += text
            elif proc.poll() is not None:
                break
        status = proc.wait(timeout=10)
        os.close(main)
        self.assertEqual(steps, [], f'the script never asked for {steps!r}; it printed:\n{output}')
        return status, output

    def calls(self, prefix=''):
        path = self.fake/'calls'
        lines = path.read_text().splitlines() if path.exists() else []
        return [line for line in lines if line.startswith(prefix)]

    def installs(self):
        return [line.split('--device ')[1].split()[0] for line in self.calls('xcrun devicectl device install app')]

    def builds(self):
        return [line for line in self.calls('xcodebuild') if ' build' in line and '-showBuildSettings' not in line]

    # The list

    def test_the_list_holds_paired_iphones_and_ipads_only_with_their_full_ids(self):
        result = self.run_script('--list')
        self.assertEqual(result.returncode, 0)
        lines = result.stderr.splitlines()
        self.assertEqual(len(lines), 3)
        self.assertNotIn('SIM-0001', result.stderr)
        self.assertIn(IPHONE, lines[2])
        self.assertTrue(lines[0].endswith("Sam's iPad"))
        self.assertTrue(lines[2].endswith('Sam\u2019s iPhone'))
        self.assertIn('locked', lines[0])
        self.assertIn('Wi-Fi', lines[1])
        self.assertIn('USB', lines[2])

    def test_the_json_list_gives_each_device_its_id_name_model_connection_and_state(self):
        result = self.run_script('--list', '--json')
        self.assertEqual(result.returncode, 0)
        devices = json.loads(result.stdout)
        self.assertEqual(devices[0], {'id': IPAD, 'name': "Sam's iPad", 'model': 'iPad Pro 11-inch (M4)',
                                      'connection': '-', 'state': 'locked'})
        self.assertEqual([d['state'] for d in devices], ['locked', 'ready', 'ready'])

    def test_a_device_that_does_not_answer_is_unreachable(self):
        (self.fake/'state'/IPAD_MINI).unlink()
        self.assertIn('unreachable', [l for l in self.run_script('--list').stderr.splitlines() if 'mini' in l][0])

    # Without a terminal

    def test_without_a_device_and_a_terminal_it_prints_the_list_and_builds_nothing(self):
        result = self.run_script()
        self.assertEqual(result.returncode, 2)
        self.assertIn('DEVICE=', result.stderr)
        self.assertIn(IPHONE, result.stderr)
        self.assertEqual(self.calls('xcodebuild'), [])

    def test_a_repo_without_a_scheme_or_a_project_stops_before_the_device_list(self):
        for settings in ({'IOS_SCHEME': ''}, {'IOS_WORKSPACE': ''}, {'IOS_PROJECT': 'a.xcodeproj'}, {'CONFIG': 'x'}):
            with self.subTest(settings=settings):
                result = self.run_script(DEVICE=IPHONE, **settings)
                self.assertEqual(result.returncode, 2)
                self.assertIn('the Makefile must set', result.stderr)
        self.assertEqual(self.calls(), [])

    def test_a_device_id_builds_once_then_installs_and_opens_the_app(self):
        result = self.run_script(DEVICE=IPHONE.lower())
        self.assertEqual(result.returncode, 0, result.stderr)
        build = self.builds()
        self.assertEqual(len(build), 1)
        for part in ('-workspace ios/muxify.xcworkspace', '-scheme muxify', '-configuration Release',
                     '-destination generic/platform=iOS', '-derivedDataPath build/ios-install',
                     '-allowProvisioningUpdates'):
            self.assertIn(part, build[0])
        self.assertNotIn('DEVELOPMENT_TEAM', build[0])
        self.assertEqual(self.calls('xcrun devicectl device install'),
                         [f'xcrun devicectl device install app --quiet --device {IPHONE} {APP}'])
        self.assertEqual(self.calls('xcrun devicectl device process'),
                         [f'xcrun devicectl device process launch --quiet --device {IPHONE} --terminate-existing '
                          'dev.example.app'])

    def test_an_exact_name_wins_over_a_part_of_a_longer_name(self):
        self.assertEqual(self.run_script(DEVICE="sam's ipad mini").returncode, 0)
        self.assertEqual(self.installs(), [IPAD_MINI])

    def test_a_part_of_one_name_picks_that_device(self):
        self.assertEqual(self.run_script(DEVICE='IPHONE').returncode, 0)
        self.assertEqual(self.installs(), [IPHONE])

    def test_a_name_with_the_curly_quote_of_ios_matches_its_device(self):
        self.assertEqual(self.run_script(DEVICE='sam\u2019s iphone').returncode, 0)
        self.assertEqual(self.installs(), [IPHONE])

    def test_a_part_of_two_names_or_of_none_asks_for_more_and_builds_nothing(self):
        for device in ('ipa', 'pixel'):
            with self.subTest(device=device):
                result = self.run_script(DEVICE=device)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(self.calls('xcodebuild'), [])
        self.assertIn('more than one', self.run_script(DEVICE='ipa').stderr)

    def test_a_device_that_is_not_ready_stops_before_the_build(self):
        result = self.run_script(DEVICE="Sam's iPad")
        self.assertEqual(result.returncode, 3)
        self.assertIn('Unlock it', result.stderr)
        self.assertEqual(self.calls('xcodebuild'), [])

    def test_all_builds_once_and_installs_on_every_ready_device(self):
        self.assertEqual(self.run_script(DEVICE='all').returncode, 0)
        self.assertEqual(len(self.builds()), 1)
        self.assertEqual(self.installs(), [IPAD_MINI, IPHONE])

    def test_all_with_no_ready_device_stops_before_the_build(self):
        self.states(locked=[IPHONE, IPAD_MINI])
        self.assertEqual(self.run_script(DEVICE='all').returncode, 3)
        self.assertEqual(self.calls('xcodebuild'), [])

    def test_a_failed_install_exits_4_and_keeps_going_to_the_next_device(self):
        (self.fake/'fail-install'/IPAD_MINI).write_text('1')
        result = self.run_script(DEVICE='all')
        self.assertEqual(result.returncode, 4)
        self.assertIn('The device is locked.', result.stderr)
        self.assertEqual(self.installs(), [IPAD_MINI, IPHONE])
        self.assertEqual(len(self.calls('xcrun devicectl device process launch')), 1)

    def test_the_options_reach_the_build_and_launch_0_skips_the_launch(self):
        self.assertEqual(self.run_script(DEVICE=IPHONE, CONFIG='Debug', TEAM='ABCDE12345', LAUNCH='0',
                                         IOS_WORKSPACE='', IOS_PROJECT='app/app.xcodeproj').returncode, 0)
        build = self.builds()[0]
        for part in ('-project app/app.xcodeproj', '-configuration Debug', 'DEVELOPMENT_TEAM=ABCDE12345'):
            self.assertIn(part, build)
        self.assertEqual(self.calls('xcrun devicectl device process'), [])

    def test_the_prepare_step_runs_before_the_build_from_the_repo_root(self):
        result = self.run_script(DEVICE=IPHONE, IOS_PREPARE='echo "prepare $(basename "$PWD")" >>"$FAKE/calls"')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls()[self.calls().index('prepare repo') + 1].split()[0], 'xcodebuild')

    def test_a_failed_prepare_or_build_exits_with_its_status_and_installs_nothing(self):
        self.assertEqual(self.run_script(DEVICE=IPHONE, IOS_PREPARE='exit 7').returncode, 7)
        self.assertEqual(self.calls('xcodebuild'), [])
        self.assertEqual(self.run_script(DEVICE=IPHONE, FAKE_BUILD_EXIT='65').returncode, 65)
        self.assertEqual(self.installs(), [])

    # In a terminal

    def test_a_person_picks_a_device_by_its_number(self):
        status, out = self.run_in_terminal([('Install on which?', '3')])
        self.assertEqual(status, 0, out)
        self.assertIn('Sam\u2019s iPhone', [l for l in out.splitlines() if l.lstrip().startswith('3 ')][0])
        self.assertEqual(self.installs(), [IPHONE])

    def test_a_installs_on_every_ready_device_and_a_wrong_answer_asks_again(self):
        status, out = self.run_in_terminal([('Install on which?', '9'), ('Type a number from 1 to 3', 'a')])
        self.assertEqual(status, 0, out)
        self.assertEqual(self.installs(), [IPAD_MINI, IPHONE])

    def test_r_scans_again(self):
        self.states(ready=[IPAD], folder='next')
        status, out = self.run_in_terminal([('Install on which?', 'r'), ('Install on which?', '1')])
        self.assertEqual(status, 0, out)
        self.assertEqual(self.installs(), [IPAD])

    def test_a_locked_device_waits_for_the_person_to_unlock_it_before_the_build(self):
        self.states(ready=[IPAD], folder='next')
        status, out = self.run_in_terminal([('Install on which?', '1'), ('Unlock it. Then press Enter.', '')])
        self.assertEqual(status, 0, out)
        self.assertEqual(self.installs(), [IPAD])

    def test_a_device_id_in_a_terminal_does_not_ask(self):
        status, out = self.run_in_terminal([], DEVICE=IPHONE)
        self.assertEqual(status, 0, out)
        self.assertNotIn('Install on which?', out)

    def test_a_failed_install_in_a_terminal_asks_to_unlock_and_tries_again(self):
        (self.fake/'fail-install'/IPHONE).write_text('1')
        status, out = self.run_in_terminal([('press Enter to try again', '')], DEVICE=IPHONE)
        self.assertEqual(status, 0, out)
        self.assertEqual(self.installs(), [IPHONE, IPHONE])


class IosInstallMkTest(unittest.TestCase):
    def test_install_ios_passes_the_settings_and_leaves_install_to_the_repo(self):
        root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root)
        (root/'scripts').mkdir()
        shutil.copy(SCRIPTS/'ios-install.mk', root/'scripts'/'ios-install.mk')
        script = root/'scripts'/'ios-install'
        script.write_text('#!/bin/sh\necho "$IOS_PROJECT $IOS_SCHEME $DEVICE"\n')
        script.chmod(0o755)
        (root/'Makefile').write_text('install:\n\t@echo the tool\nIOS_PROJECT := A.xcodeproj\nIOS_SCHEME := A\n'
                                     'include scripts/ios-install.mk\n')

        def make(*args):
            env = {k: v for k, v in os.environ.items() if k not in ('MAKEFLAGS', 'MAKELEVEL', 'DEVICE')}
            result = subprocess.run(['make', '-s', *args], cwd=root, env=env, capture_output=True, text=True, timeout=30)
            return result.returncode, result.stdout, result.stderr

        self.assertEqual(make('install-ios', 'DEVICE=ipad'), (0, 'A.xcodeproj A ipad\n', ''))
        self.assertEqual(make('install'), (0, 'the tool\n', ''))


if __name__ == '__main__':
    unittest.main()
