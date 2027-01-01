"""Tests of scripts/full-run.sh, with stubs of the simulator, pnpm, Metro and gh: python3 -I -m unittest discover -s
scripts -p 'test_*.py'"""

import json
import os
import pathlib
import subprocess
import tempfile
import textwrap
import time
import unittest

import full_run_status

SCRIPT = pathlib.Path(__file__).resolve().parent/'full-run.sh'

# Each stub writes its call to calls.txt. The check of the Debug app fails when $TMP/app-stale exists, and its build
# when $TMP/build-fails or $TMP/build-fails-<device> exists. The e2e run fails when $TMP/e2e-fails exists, and gh lists an open issue when
# $TMP/issue exists. IOS_SIM is the scripts/ios-sim of the checkout under test; the others are on the PATH.
IOS_SIM = '''
        echo "ios-sim $*" >>"$TMP/calls.txt"
        [ "$1" = run ] || exit 0
        case "$*" in *"-- true") [ -e "$TMP/lease-busy-$2" ] && exit 1; exit 0;; esac
        case "$*" in *native_build.py*)
          [ -e "$TMP/app-stale" ] || exit 0
          echo "build-app $2" >>"$TMP/calls.txt"
          [ -e "$TMP/build-fails" ] || [ -e "$TMP/build-fails-$2" ] && exit 1
          exit 0;;
        esac
        n=$(( $(cat "$TMP/runs" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$TMP/runs"
        run=$(printf 'run%04d' "$n"); mkdir -p "build/e2e/runs/$run"; echo 7 >"build/e2e/runs/$run/seed"
        echo "run $run: 1 suite(s), seed 7, evidence in build/e2e/runs/$run"
        if [ -e "$TMP/e2e-flaky" ]; then
          echo 'FAIL: header did not open' >"build/e2e/runs/$run/header.log"
          echo '[{"suite": "header", "verdict": "FLAKY"}, {"suite": "go-to", "verdict": "PASS"}]' >"build/e2e/runs/$run/results.json"
          exit 1
        fi
        if [ -e "$TMP/e2e-fails" ]; then
          echo '[{"suite": "header", "verdict": "FAIL"}, {"suite": "go-to", "verdict": "PASS"}]' >"build/e2e/runs/$run/results.json"
          exit 1
        fi
        if [ -e "$TMP/e2e-env-fails" ]; then
          echo '[{"suite": "key-row", "verdict": "FAIL", "cause": "the simulator keyboard"}, {"suite": "header", "verdict": "FAIL", "cause": null}]' \
            >"build/e2e/runs/$run/results.json"
          exit 1
        fi
        echo '[{"suite": "header", "verdict": "PASS"}]' >"build/e2e/runs/$run/results.json"
        [ -e "$TMP/hold" ] && while [ -e "$TMP/hold" ]; do sleep 0.1; done
        exit 0'''

STUBS = {
    'pnpm': 'echo "pnpm $* in $PWD" >>"$TMP/calls.txt"',
    'lsof': '''
        # With $TMP/other-metro: n lookups of port 8081 find a Metro of another checkout, then the port is free.
        [ -e "$TMP/other-metro" ] || exit 0
        left=$(cat "$TMP/other-metro"); [ "$left" -gt 0 ] || exit 0
        [ "$1" = -a ] && { echo n/somewhere/else; exit 0; }
        echo $((left - 1)) >"$TMP/other-metro"; echo 4242''',
    'npx': 'echo "npx $* in $PWD" >>"$TMP/calls.txt"; echo "$EXPO_PUBLIC_MUXIFY_CLI_BASE_URL" >"$TMP/metro-base"; exec sleep 30',
    'curl': 'echo packager-status:running',
    'gh': '''
        echo "gh $*" >>"$TMP/calls.txt"
        case "$*" in *--label*) echo "[]"; exit 0;; "label list"*) echo "[]"; exit 0;; esac
        if [ "$1 $2" = "issue list" ]; then [ -e "$TMP/issue" ] && echo 12; exit 0; fi
        [ "$1 $2" = "issue create" ] && echo https://github.com/x/y/issues/13
        exit 0''',
}


# The e2e/run.sh of the checkout under test: it lists three suites, and a run of jest: suites writes a run of its
# own and fails when $TMP/jest-fails exists. The jest group waits while $TMP/jest-hold exists.
RUN_SH = '''#!/bin/bash
echo "e2e/run.sh $* (device ${SIMULATOR_UDID:-none}, TMUX ${TMUX:-none})" >>"$TMP/calls.txt"
echo "${EXPO_PUBLIC_MUXIFY_CLI_BASE_URL:-none}" >"$TMP/suite-base"
if [ "$1" = --list ]; then printf '%s\\n' header jest:composer jest:control-mode; exit 0; fi
while [ -e "$TMP/jest-hold" ]; do sleep 0.1; done
mkdir -p build/e2e/runs/jest0001; echo 3 >build/e2e/runs/jest0001/seed
echo "run jest0001: $# suite(s), seed 3, evidence in build/e2e/runs/jest0001"
if [ -e "$TMP/jest-fails" ]; then
  echo '[{"suite": "jest:composer", "verdict": "FAIL"}]' >build/e2e/runs/jest0001/results.json; exit 1
fi
echo '[{"suite": "jest:composer", "verdict": "PASS"}]' >build/e2e/runs/jest0001/results.json
'''

# The e2e/host_cli.py of the checkout under test: the Host CLI is too old when $TMP/host-cli-old exists.
HOST_CLI = '''import os, pathlib, sys
tmp = pathlib.Path(os.environ['TMP'])
with open(tmp/'calls.txt', 'a') as calls:
    print('host_cli.py', *sys.argv[1:], os.environ.get('EXPO_PUBLIC_MUXIFY_CLI_BASE_URL', 'cli-latest'), file=calls)
if (tmp/'host-cli-old').exists():
    sys.exit('host_cli: older than cli-latest')
'''

# The scripts/good_to_ship.py of the checkout under test: another run has the claim when $TMP/claimed exists.
GOOD_TO_SHIP = '''import os, pathlib, sys
tmp = pathlib.Path(os.environ['TMP'])
with open(tmp/'calls.txt', 'a') as calls:
    print('good_to_ship', *sys.argv[1:], file=calls)
sys.exit(3 if sys.argv[1] == 'claim' and (tmp/'claimed').exists() else 0)
'''


class FullRunTest(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        bin = self.tmp/'bin'
        bin.mkdir()
        for name, body in STUBS.items():
            (bin/name).write_text('#!/bin/bash\n' + textwrap.dedent(body).strip() + '\n')
            (bin/name).chmod(0o755)
        self.origin = self.tmp/'origin.git'
        self.checkout = self.tmp/'checkout'
        git = ['git', '-c', 'user.name=t', '-c', 'user.email=t@t']
        subprocess.run(['git', 'init', '-q', '--bare', '-b', 'master', str(self.origin)], check=True)
        subprocess.run(['git', 'clone', '-q', str(self.origin), str(self.checkout)], check=True,
                       stderr=subprocess.DEVNULL)
        (self.checkout/'scripts').mkdir()
        (self.checkout/'scripts/full-run.sh').write_text(SCRIPT.read_text())
        (self.checkout/'scripts/flaky_issues.py').write_text((SCRIPT.parent/'flaky_issues.py').read_text())
        (self.checkout/'scripts/ios-sim').write_text('#!/bin/bash\n' + textwrap.dedent(IOS_SIM).strip() + '\n')
        (self.checkout/'scripts/ios-sim').chmod(0o755)
        (self.checkout/'scripts/good_to_ship.py').write_text(GOOD_TO_SHIP)
        (self.checkout/'e2e').mkdir()
        (self.checkout/'e2e/run.sh').write_text(RUN_SH)
        (self.checkout/'e2e/host_cli.py').write_text(HOST_CLI)
        subprocess.run(git + ['-C', str(self.checkout), 'add', '-A'], check=True)
        subprocess.run(git + ['-C', str(self.checkout), 'commit', '-qm', 'First'], check=True)
        subprocess.run(['git', '-C', str(self.checkout), 'push', '-q', 'origin', 'HEAD:master'], check=True)
        self.env = {**os.environ, 'PATH': '%s:%s' % (bin, os.environ['PATH']), 'TMP': str(self.tmp),
                    'MUXIFY_FULL_RUN_DIR': str(self.tmp/'state'), 'MUXIFY_HOST_CLI_DIR': str(self.tmp),
                    'MUXIFY_FULL_RUN_WAIT': '2', 'MUXIFY_FULL_RUN_POLL': '1'}

    def run_script(self, **kwargs):
        return subprocess.run(['bash', str(self.checkout/'scripts/full-run.sh')], capture_output=True, text=True,
                              env=self.env, **kwargs)

    def run_script_with(self, **env):
        return subprocess.run(['bash', str(self.checkout/'scripts/full-run.sh')], capture_output=True, text=True,
                              env={**self.env, **env})

    def calls(self):
        return (self.tmp/'calls.txt').read_text().splitlines()

    def test_a_pass_runs_the_suites_and_tailnet_in_its_own_worktree_and_closes_the_issue(self):
        (self.tmp/'issue').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        tree = str(self.tmp/'state/worktree')
        calls = self.calls()
        self.assertIn('pnpm install --frozen-lockfile in %s' % tree, calls)
        self.assertIn('npx expo start --port 8081 in %s' % tree, calls)
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', calls)
        self.assertIn('ios-sim run ipad -- bash e2e/run.sh --no-jest', calls)
        self.assertIn('pnpm test:tailnet in %s' % tree, calls)
        self.assertFalse(any(call.startswith('build-app') for call in calls))
        self.assertTrue(any(call.startswith('gh issue close 12 --comment The full run on') for call in calls))
        self.assertFalse((self.tmp/'state/lock').exists())

    def status_calls(self):
        return [call for call in self.calls() if call.startswith('good_to_ship ')]

    def master(self):
        return subprocess.run(['git', '-C', str(self.checkout), 'rev-parse', 'HEAD'], capture_output=True, text=True,
                              check=True).stdout.strip()

    def test_a_pass_claims_the_commit_before_the_suites_and_marks_it_good(self):
        self.assertEqual(self.run_script().returncode, 0)
        calls = self.calls()
        self.assertEqual(self.status_calls(), ['good_to_ship claim', 'good_to_ship good %s' % self.master()])
        self.assertLess(calls.index('good_to_ship claim'), calls.index('ios-sim run iphone -- bash e2e/run.sh --no-jest'))

    def test_a_failure_marks_the_commit_red_with_the_new_or_the_open_issue(self):
        (self.tmp/'e2e-fails').touch()
        self.run_script()
        self.assertEqual(self.status_calls()[1:], ['good_to_ship red %s 13' % self.master()])
        (self.tmp/'issue').touch()
        self.run_script()
        self.assertEqual(self.status_calls()[3:], ['good_to_ship red %s 12' % self.master()])

    def test_a_claim_of_another_computer_ends_the_run_with_75_before_any_suite(self):
        (self.tmp/'claimed').touch()
        self.assertEqual(self.run_script().returncode, 75)
        self.assertEqual(self.status_calls(), ['good_to_ship claim'])
        self.assertFalse(any(call.startswith('ios-sim') for call in self.calls()))

    def test_a_run_that_had_no_simulator_gives_the_claim_back(self):
        (self.tmp/'lease-busy-iphone').touch()
        (self.tmp/'lease-busy-ipad').touch()
        self.assertEqual(self.run_script().returncode, 75)
        self.assertEqual(self.status_calls()[1:], ['good_to_ship release %s' % self.master()])

    def test_a_limited_run_and_a_dry_run_say_nothing_about_the_commit(self):
        for limit in ('MUXIFY_FULL_RUN_DEVICES', 'ipad'), ('MUXIFY_FULL_RUN_SUITES', 'header'), \
                ('MUXIFY_FULL_RUN_TAILNET', '0'), ('MUXIFY_FULL_RUN_DRY_RUN', '1'):
            with self.subTest(limit=limit):
                self.assertEqual(self.run_script_with(**dict([limit])).returncode, 0)
                self.assertEqual(self.status_calls(), [])

    def test_the_app_and_the_suites_take_the_host_cli_that_was_checked_at_the_start_not_a_later_release(self):
        result = self.run_script_with(EXPO_PUBLIC_MUXIFY_CLI_BASE_URL='file:///old/')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual([call for call in self.calls() if call.startswith('host_cli.py')],
                         ['host_cli.py check %s --published cli-latest' % self.tmp])
        base = 'file://%s/' % self.tmp
        self.assertEqual((self.tmp/'metro-base').read_text().strip(), base)
        self.assertEqual((self.tmp/'suite-base').read_text().strip(), base)

    def test_a_host_cli_older_than_the_published_one_stops_the_run_before_any_suite(self):
        (self.tmp/'host-cli-old').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn('older than cli-latest', result.stderr)
        self.assertFalse(any(call.startswith(('e2e/run.sh', 'ios-sim', 'npx', 'gh')) for call in self.calls()))

    def test_a_failure_opens_the_issue_with_the_failed_checks_and_the_seed(self):
        (self.tmp/'e2e-fails').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        [create] = [call for call in self.calls() if call.startswith('gh issue create')]
        self.assertIn('--title Full verify failed on master', create)
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('The iphone run `run0001`, seed 7, evidence in', log)
        self.assertIn('The ipad run `run0002`, seed 7, evidence in', log)
        self.assertIn('- FAIL `header`', log)
        self.assertNotIn('go-to', log)

    def test_an_app_of_other_native_code_is_built_again_before_the_suites(self):
        (self.tmp/'app-stale').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = self.calls()
        self.assertLess(calls.index('build-app iphone'), calls.index('ios-sim run iphone -- bash e2e/run.sh --no-jest'))
        self.assertLess(calls.index('build-app ipad'), calls.index('ios-sim run ipad -- bash e2e/run.sh --no-jest'))

    def test_a_failed_build_runs_no_suite_and_opens_the_issue_with_it(self):
        (self.tmp/'app-stale').touch()
        (self.tmp/'build-fails').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertNotIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', self.calls())
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('- FAIL the build of the Debug app on the iphone (exit 1), so no iphone suite ran', log)
        self.assertNotIn('wrote no results.json', log)

    def test_a_failed_ipad_build_still_runs_the_iphone_suites_and_names_the_ipad_in_the_issue(self):
        (self.tmp/'app-stale').touch()
        (self.tmp/'build-fails-ipad').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        calls = self.calls()
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', calls)
        self.assertNotIn('ios-sim run ipad -- bash e2e/run.sh --no-jest', calls)
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('- FAIL the build of the Debug app on the ipad (exit 1), so no ipad suite ran', log)
        self.assertIn('The iphone run `run0001`', log)

    def test_a_failure_with_a_cause_outside_the_suite_names_the_cause_in_the_issue(self):
        (self.tmp/'e2e-env-fails').touch()
        self.assertEqual(self.run_script().returncode, 1)
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('- FAIL `key-row`, no second try: the simulator keyboard', log)
        self.assertIn('- FAIL `header`\n', log)

    def test_a_failure_with_the_issue_open_adds_a_comment(self):
        (self.tmp/'e2e-fails').touch()
        (self.tmp/'issue').touch()
        self.run_script()
        self.assertTrue(any(call.startswith('gh issue comment 12') for call in self.calls()))
        self.assertFalse(any(call.startswith('gh issue create') for call in self.calls()))

    def test_a_start_while_a_run_is_busy_asks_for_one_more_run(self):
        (self.tmp/'hold').touch()
        busy = subprocess.Popen(['bash', str(self.checkout/'scripts/full-run.sh')], stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, env=self.env)
        try:
            for _ in range(200):
                if (self.tmp/'calls.txt').exists() and 'ios-sim run' in (self.tmp/'calls.txt').read_text():
                    break
                subprocess.run(['sleep', '0.05'])
            second = self.run_script()
            self.assertEqual(second.returncode, 0)
            self.assertIn('A full run is busy', second.stdout)
        finally:
            (self.tmp/'hold').unlink()
        output, _ = busy.communicate(timeout=60)
        self.assertIn('one more run, on the newest master', output)
        self.assertEqual(self.calls().count('ios-sim run iphone -- bash e2e/run.sh --no-jest'), 2)

    def test_a_copy_of_the_script_outside_the_checkout_runs_the_checkouts_origin(self):
        copy = self.tmp/'copy.sh'
        copy.write_text(SCRIPT.read_text())
        result = subprocess.run(['bash', str(copy)], capture_output=True, text=True,
                                env={**self.env, 'MUXIFY_FULL_RUN_REPO': str(self.checkout)})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', self.calls())

    def test_a_metro_of_another_checkout_that_stays_ends_the_wait_with_75_and_runs_nothing(self):
        (self.tmp/'other-metro').write_text('99')
        result = self.run_script()
        self.assertEqual(result.returncode, 75)
        self.assertIn('serves /somewhere/else, not', result.stdout)
        self.assertIn('wait 1s', result.stdout)
        self.assertIn('no full run now', result.stdout)
        self.assertFalse((self.tmp/'calls.txt').exists())

    def test_a_metro_of_another_checkout_that_stops_lets_the_run_go_on(self):
        (self.tmp/'other-metro').write_text('1')
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('wait 1s', result.stdout)
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', self.calls())

    def test_an_ipad_that_an_agent_holds_is_a_failure_in_the_issue_and_the_iphone_still_runs(self):
        (self.tmp/'lease-busy-ipad').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertIn('The ipad simulator is held by another agent: wait 1s', result.stdout)
        self.assertNotIn('ios-sim run ipad -- bash e2e/run.sh --no-jest', self.calls())
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('- FAIL the ipad simulator was held by another agent until the deadline, so no ipad suite ran', log)
        self.assertIn('The iphone run `run0001`', log)

    def test_a_flaky_suite_alone_does_not_fail_the_run_and_opens_its_own_issue(self):
        (self.tmp/'e2e-flaky').touch()
        (self.tmp/'issue').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = self.calls()
        self.assertTrue(json.loads((self.tmp/'state/last-run.json').read_text())['passed'])
        [create] = [call for call in calls if call.startswith('gh issue create')]
        self.assertIn('--title Flaky: header --label flaky', create)
        self.assertTrue(any(call.startswith('gh issue close 12 --comment The full run on') for call in calls))
        self.assertFalse(any('Full verify failed' in call and 'create' in call for call in calls))

    def test_the_dry_run_prints_the_gh_commands_that_write_and_runs_none(self):
        (self.tmp/'e2e-flaky').touch()
        result = self.run_script_with(MUXIFY_FULL_RUN_DRY_RUN='1')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("would run: gh issue create --title 'Flaky: header'", result.stdout)
        self.assertFalse(any(call.startswith(('gh issue create', 'gh label create')) for call in self.calls()))

    def test_no_free_simulator_is_a_skipped_night_without_an_issue(self):
        (self.tmp/'lease-busy-iphone').touch()
        (self.tmp/'lease-busy-ipad').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 75)
        self.assertFalse(any(call.startswith('gh ') for call in self.calls()))
        self.assertIn('No simulator was free', result.stdout)

    def test_a_limited_run_runs_only_its_simulators_and_suites_and_no_tailnet_test(self):
        result = self.run_script_with(MUXIFY_FULL_RUN_DEVICES='ipad', MUXIFY_FULL_RUN_SUITES='keyboard-latch',
                                      MUXIFY_FULL_RUN_TAILNET='0')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = self.calls()
        self.assertIn('ios-sim run ipad -- bash e2e/run.sh keyboard-latch', calls)
        self.assertNotIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', calls)
        self.assertFalse(any(call.startswith('pnpm test:tailnet') for call in calls))

    def test_the_jest_group_runs_outside_the_lease_while_a_device_suite_holds_it(self):
        (self.tmp/'hold').touch()
        busy = subprocess.Popen(['bash', str(self.checkout/'scripts/full-run.sh')], stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True,
                                env={**self.env, 'MUXIFY_FULL_RUN_DEVICES': 'iphone', 'MUXIFY_FULL_RUN_TAILNET': '0'})
        try:
            for _ in range(300):
                text = (self.tmp/'calls.txt').read_text() if (self.tmp/'calls.txt').exists() else ''
                if 'e2e/run.sh jest:composer jest:control-mode' in text and 'ios-sim run iphone -- bash' in text:
                    break
                subprocess.run(['sleep', '0.05'])
            # Both are in progress at once: the device suite holds the lease, the jest group has started.
            self.assertIn('ios-sim run iphone -- bash e2e/run.sh --no-jest', text)
            self.assertIn('e2e/run.sh jest:composer jest:control-mode (device none, TMUX none)', text)
            self.assertNotIn('ios-sim run iphone -- bash e2e/run.sh jest', text)
        finally:
            (self.tmp/'hold').unlink()
        output, _ = busy.communicate(timeout=60)
        self.assertEqual(busy.returncode, 0, output)
        self.assertIn('the jest group (outside the lease)', output)

    def test_a_failed_jest_group_fails_the_run_and_names_its_run_in_the_issue(self):
        (self.tmp/'jest-fails').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('The jest run `jest0001`, seed 3, evidence in', log)
        self.assertIn('- FAIL `jest:composer`', log)
        self.assertIn('The iphone run `run0001`', log)

    def test_a_limit_of_a_jest_suite_runs_no_device_suite_and_needs_no_simulator(self):
        (self.tmp/'lease-busy-iphone').touch()
        (self.tmp/'lease-busy-ipad').touch()
        result = self.run_script_with(MUXIFY_FULL_RUN_SUITES='jest:composer', MUXIFY_FULL_RUN_TAILNET='0')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = self.calls()
        self.assertIn('e2e/run.sh jest:composer (device none, TMUX none)', calls)
        self.assertFalse(any(call.startswith('ios-sim run') for call in calls))


    def test_a_run_that_started_suites_writes_the_record(self):
        result = self.run_script_with(MUXIFY_FULL_RUN_SUITES='jest:composer', MUXIFY_FULL_RUN_TAILNET='0')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        record = json.loads((self.tmp/'state/last-run.json').read_text())
        self.assertTrue(record['passed'])
        self.assertEqual(record['run'], 'jest:jest0001')
        self.assertEqual(len(record['commit']), 40)

    def push_script(self, text):
        (self.checkout/'scripts/full-run.sh').write_text(text)
        git = ['git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-C', str(self.checkout)]
        subprocess.run(git + ['commit', '-qam', 'New script'], check=True)
        subprocess.run(git + ['push', '-q', 'origin', 'HEAD:master'], check=True)
        # The running copy is the old script, as in a checkout that is behind master.
        self.old = self.tmp/'old.sh'
        self.old.write_text(SCRIPT.read_text())

    def test_master_with_another_script_runs_its_own_copy_once(self):
        self.push_script('#!/bin/bash\necho "master copy, updated=$MUXIFY_FULL_RUN_UPDATED repo=$MUXIFY_FULL_RUN_REPO"\n')
        result = subprocess.run(['bash', str(self.old)], capture_output=True, text=True,
                                env={**self.env, 'MUXIFY_FULL_RUN_REPO': str(self.checkout)})
        self.assertIn('master copy, updated=1 repo=%s' % self.checkout, result.stdout, result.stdout + result.stderr)
        self.assertFalse((self.tmp/'calls.txt').exists(), 'the old copy ran no step of its own')

    def test_the_guard_stops_a_second_update(self):
        self.push_script('#!/bin/bash\necho "master copy"\n')
        result = subprocess.run(['bash', str(self.old)], capture_output=True, text=True,
                                env={**self.env, 'MUXIFY_FULL_RUN_REPO': str(self.checkout),
                                     'MUXIFY_FULL_RUN_UPDATED': '1', 'MUXIFY_FULL_RUN_SUITES': 'jest:composer',
                                     'MUXIFY_FULL_RUN_TAILNET': '0'})
        self.assertNotIn('master copy', result.stdout)
        self.assertIn('full run of master at', result.stdout, result.stdout + result.stderr)


class StatusTest(unittest.TestCase):
    def record(self, hours_ago, passed=True):
        stamp = time.strftime(full_run_status.TIME, time.gmtime(time.time() - hours_ago * 3600))
        return dict(time=stamp, commit='a' * 40, passed=passed, run='r1')

    def test_no_run_proposes(self):
        self.assertEqual(full_run_status.lines(None, time.time(), None)[-1], full_run_status.PROPOSE)

    def test_an_old_run_proposes(self):
        out = full_run_status.lines(self.record(30), time.time(), 4)
        self.assertEqual(out[-1], full_run_status.PROPOSE)
        self.assertIn('4', out[2])

    def test_a_young_failed_run_does_not_propose(self):
        out = full_run_status.lines(self.record(2, passed=False), time.time(), 0)
        self.assertNotIn(full_run_status.PROPOSE, out)
        self.assertIn('FAILED', out[0])
        self.assertIn('2.0 h ago', out[0])


if __name__ == '__main__':
    unittest.main()
