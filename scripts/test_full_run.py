"""Tests of scripts/full-run.sh, with stubs of the simulator, pnpm, Metro and gh: python3 -I -m unittest discover -s
scripts -p 'test_*.py'"""

import json
import os
import pathlib
import subprocess
import tempfile
import textwrap
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent/'full-run.sh'

# Each stub writes its call to calls.txt. The check of the Debug app fails when $TMP/app-stale exists, and its build
# when $TMP/build-fails or $TMP/build-fails-<device> exists. The e2e run fails when $TMP/e2e-fails exists, and gh lists an open issue when
# $TMP/issue exists.
STUBS = {
    'ios-sim': '''
        echo "ios-sim $*" >>"$TMP/calls.txt"
        [ "$1" = run ] || exit 0
        case "$*" in *native_build.py*)
          [ -e "$TMP/app-stale" ] || exit 0
          echo "build-app $2" >>"$TMP/calls.txt"
          [ -e "$TMP/build-fails" ] || [ -e "$TMP/build-fails-$2" ] && exit 1
          exit 0;;
        esac
        n=$(( $(cat "$TMP/runs" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$TMP/runs"
        run=$(printf 'run%04d' "$n"); mkdir -p "build/e2e/runs/$run"; echo 7 >"build/e2e/runs/$run/seed"
        if [ -e "$TMP/e2e-fails" ]; then
          echo '[{"suite": "header", "verdict": "FAIL"}, {"suite": "go-to", "verdict": "PASS"}]' >"build/e2e/runs/$run/results.json"
          exit 1
        fi
        echo '[{"suite": "header", "verdict": "PASS"}]' >"build/e2e/runs/$run/results.json"
        [ -e "$TMP/hold" ] && while [ -e "$TMP/hold" ]; do sleep 0.1; done
        exit 0''',
    'pnpm': 'echo "pnpm $* in $PWD" >>"$TMP/calls.txt"',
    'lsof': 'exit 0',
    'npx': 'echo "npx $* in $PWD" >>"$TMP/calls.txt"; exec sleep 30',
    'curl': 'echo packager-status:running',
    'gh': '''
        echo "gh $*" >>"$TMP/calls.txt"
        if [ "$1 $2" = "issue list" ]; then [ -e "$TMP/issue" ] && echo 12; exit 0; fi
        [ "$1 $2" = "issue create" ] && echo https://github.com/x/y/issues/13
        exit 0''',
}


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
        subprocess.run(git + ['-C', str(self.checkout), 'add', '-A'], check=True)
        subprocess.run(git + ['-C', str(self.checkout), 'commit', '-qm', 'First'], check=True)
        subprocess.run(['git', '-C', str(self.checkout), 'push', '-q', 'origin', 'HEAD:master'], check=True)
        self.env = {**os.environ, 'PATH': '%s:%s' % (bin, os.environ['PATH']), 'TMP': str(self.tmp),
                    'MUXIFY_FULL_RUN_DIR': str(self.tmp/'state'), 'MUXIFY_HOST_CLI_DIR': str(self.tmp)}

    def run_script(self, **kwargs):
        return subprocess.run(['bash', str(self.checkout/'scripts/full-run.sh')], capture_output=True, text=True,
                              env=self.env, **kwargs)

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
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh', calls)
        self.assertIn('ios-sim run ipad -- bash e2e/run.sh', calls)
        self.assertIn('pnpm test:tailnet in %s' % tree, calls)
        self.assertFalse(any(call.startswith('build-app') for call in calls))
        self.assertTrue(any(call.startswith('gh issue close 12 --comment The full run on') for call in calls))
        self.assertFalse((self.tmp/'state/lock').exists())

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
        self.assertLess(calls.index('build-app iphone'), calls.index('ios-sim run iphone -- bash e2e/run.sh'))
        self.assertLess(calls.index('build-app ipad'), calls.index('ios-sim run ipad -- bash e2e/run.sh'))

    def test_a_failed_build_runs_no_suite_and_opens_the_issue_with_it(self):
        (self.tmp/'app-stale').touch()
        (self.tmp/'build-fails').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        self.assertNotIn('ios-sim run iphone -- bash e2e/run.sh', self.calls())
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('- FAIL the build of the Debug app on the iphone (exit 1), so no iphone suite ran', log)
        self.assertNotIn('wrote no results.json', log)

    def test_a_failed_ipad_build_still_runs_the_iphone_suites_and_names_the_ipad_in_the_issue(self):
        (self.tmp/'app-stale').touch()
        (self.tmp/'build-fails-ipad').touch()
        result = self.run_script()
        self.assertEqual(result.returncode, 1)
        calls = self.calls()
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh', calls)
        self.assertNotIn('ios-sim run ipad -- bash e2e/run.sh', calls)
        log = (self.tmp/'calls.txt').read_text()
        self.assertIn('- FAIL the build of the Debug app on the ipad (exit 1), so no ipad suite ran', log)
        self.assertIn('The iphone run `run0001`', log)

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
        self.assertEqual(self.calls().count('ios-sim run iphone -- bash e2e/run.sh'), 2)

    def test_a_copy_of_the_script_outside_the_checkout_runs_the_checkouts_origin(self):
        copy = self.tmp/'copy.sh'
        copy.write_text(SCRIPT.read_text())
        result = subprocess.run(['bash', str(copy)], capture_output=True, text=True,
                                env={**self.env, 'MUXIFY_FULL_RUN_REPO': str(self.checkout)})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('ios-sim run iphone -- bash e2e/run.sh', self.calls())

    def test_a_metro_of_another_checkout_stops_the_run(self):
        (self.tmp/'bin/lsof').write_text('#!/bin/bash\n[ "$1" = -a ] && echo n/somewhere/else || echo 4242\n')
        result = self.run_script()
        self.assertEqual(result.returncode, 75)
        self.assertIn('serves /somewhere/else', result.stdout)
        self.assertNotIn('ios-sim run', (self.tmp/'calls.txt').read_text())


if __name__ == '__main__':
    unittest.main()
