"""Tests of `e2e/run.sh --repeat` and of a run that this Mac slept in or that the simulator stopped starting processes in, on a copy of e2e/ with a stub of pnpm, so that a jest: suite needs no simulator:
python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

E2E = pathlib.Path(__file__).resolve().parent

# The stub passes, except that the run listed in $TMP/fails-<n> fails: n counts the calls of the stub. Before call n,
# this Mac sleeps the seconds in $TMP/sleeps-<n>, as e2e/slept.py reads them from MUXIFY_E2E_SLEPT_FILE.
PNPM = '''#!/bin/bash
n=$(( $(cat "$STUB_DIR/calls" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$STUB_DIR/calls"
[ -e "$STUB_DIR/sleeps-$n" ] && echo $(( $(cat "$STUB_DIR/asleep") + $(cat "$STUB_DIR/sleeps-$n") )) >"$STUB_DIR/asleep"
echo "call $n: $*"
[ -e "$STUB_DIR/fails-$n" ] && { echo "FAIL: stubbed"; exit 1; }
exit 0
'''


class RunRepeatTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        shutil.copytree(E2E, self.root/'e2e', ignore=shutil.ignore_patterns('__pycache__', '*.swift'))
        (self.root/'bin').mkdir()
        (self.root/'bin/pnpm').write_text(PNPM)
        (self.root/'bin/pnpm').chmod(0o755)
        (self.root/'stub').mkdir()
        (self.root/'stub/asleep').write_text('0')
        self.addCleanup(shutil.rmtree, self.root, True)

    def run_sh(self, *args, env=None):
        env = {**os.environ, **(env or {}), 'PATH': '%s:%s' % (self.root/'bin', os.environ['PATH']), 'STUB_DIR': str(self.root/'stub'),
               'MUXIFY_E2E_SEED': '1', 'MUXIFY_E2E_SLEPT_FILE': str(self.root/'stub/asleep')}
        for name in ('TMUX', 'TMUX_PANE', 'SIMULATOR_UDID', 'MUXIFY_E2E_DEVICE'):
            env.pop(name, None)
        done = subprocess.run(['bash', str(self.root/'e2e/run.sh'), *args], cwd=self.root, env=env, capture_output=True, text=True)
        runs = sorted((self.root/'build/e2e/runs').glob('*')) if (self.root/'build/e2e/runs').exists() else []
        return done, runs[-1] if runs else None

    def test_each_named_suite_runs_n_times_with_a_log_and_a_row_for_each_run(self):
        done, run = self.run_sh('--repeat', '3', 'jest:composer')
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertIn('3 suite(s)', done.stdout)
        self.assertEqual(sorted(p.name for p in run.glob('*.log')),
                         ['jest-composer.run1.log', 'jest-composer.run2.log', 'jest-composer.run3.log'])
        rows = json.loads((run/'results.json').read_text())
        self.assertEqual([(r['suite'], r['verdict'], r['repeat']) for r in rows], [('jest:composer', 'PASS', n) for n in (1, 2, 3)])
        self.assertIn('jest:composer: 3 of 3 runs PASS (PASS PASS PASS)', (run/'summary.txt').read_text())
        self.assertIn('run 2/3', (run/'summary.txt').read_text())

    def test_a_failed_run_does_not_stop_the_next_ones_and_the_tally_says_how_many_passed(self):
        (self.root/'stub/fails-2').write_text('')
        done, run = self.run_sh('--repeat', '3', 'jest:composer')
        self.assertEqual(done.returncode, 1)
        rows = json.loads((run/'results.json').read_text())
        self.assertEqual([r['verdict'] for r in rows], ['PASS', 'FAIL', 'PASS'])
        self.assertIn('jest:composer: 2 of 3 runs PASS (PASS FAIL PASS)', (run/'summary.txt').read_text())
        self.assertIn('FAIL: stubbed', (run/'jest-composer.run2.log').read_text())
        self.assertEqual((self.root/'stub/calls').read_text().strip(), '3')

    def test_a_run_with_no_repeat_keeps_its_log_name_and_has_a_null_repeat(self):
        done, run = self.run_sh('jest:composer')
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual([p.name for p in run.glob('*.log')], ['jest-composer.log'])
        self.assertIsNone(json.loads((run/'results.json').read_text())[0]['repeat'])

    def test_repeat_with_no_suite_or_with_a_bad_number_stops_before_any_run(self):
        for args in (('--repeat', '3'), ('--repeat', 'x', 'jest:composer'), ('--repeat', '0', 'jest:composer'), ('--repeat',)):
            done, run = self.run_sh(*args)
            self.assertEqual(done.returncode, 2, args)
            self.assertIsNone(run, args)

    def test_failed_names_a_suite_once_when_it_failed_in_many_runs(self):
        (self.root/'stub/fails-1').write_text('')
        (self.root/'stub/fails-2').write_text('')
        self.run_sh('--repeat', '2', 'jest:composer')
        done, _ = self.run_sh('--failed')
        self.assertIn('1 suite(s)', done.stdout)

    def test_a_failure_after_a_sleep_gets_a_second_try_and_a_pass_then_is_no_flake(self):
        (self.root/'stub/sleeps-1').write_text('600')
        (self.root/'stub/fails-1').write_text('')
        done, run = self.run_sh('jest:composer')
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(json.loads((run/'results.json').read_text())[0]['verdict'], 'PASS')
        self.assertEqual(json.loads((run/'results.json').read_text())[0]['cause'], 'this Mac slept for 600 s')
        self.assertIn('this Mac slept for 600 s during the try', done.stdout)
        self.assertIn('the time of jest:composer is not judged', done.stdout)
        self.assertNotIn('FLAKY', done.stdout)

    def test_a_failure_after_a_sleep_that_fails_again_is_a_failure(self):
        for n in (1, 2):
            (self.root/f'stub/fails-{n}').write_text('')
        (self.root/'stub/sleeps-1').write_text('5')
        done, run = self.run_sh('jest:composer')
        self.assertEqual(done.returncode, 1)
        self.assertEqual(json.loads((run/'results.json').read_text())[0]['verdict'], 'FAIL')

    def test_a_second_try_that_a_sleep_broke_gets_one_more(self):
        for n in (1, 2):
            (self.root/f'stub/fails-{n}').write_text('')
            (self.root/f'stub/sleeps-{n}').write_text('600')
        done, run = self.run_sh('jest:composer')
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(json.loads((run/'results.json').read_text())[0]['verdict'], 'PASS')
        self.assertIn('this Mac slept for 600 s during try 2: another try', done.stdout)
        self.assertEqual((self.root/'stub/calls').read_text().strip(), '3')

    def test_tries_that_sleeps_broke_stop_at_three(self):
        for n in (1, 2, 3):
            (self.root/f'stub/fails-{n}').write_text('')
            (self.root/f'stub/sleeps-{n}').write_text('600')
        done, run = self.run_sh('jest:composer')
        self.assertEqual(done.returncode, 1)
        self.assertEqual(json.loads((run/'results.json').read_text())[0]['verdict'], 'FAIL')
        self.assertEqual((self.root/'stub/calls').read_text().strip(), '3')

    def test_a_failure_with_no_sleep_named_on_the_command_line_gets_no_second_try(self):
        (self.root/'stub/fails-1').write_text('')
        done, run = self.run_sh('jest:composer')
        self.assertEqual(done.returncode, 1)
        self.assertEqual((self.root/'stub/calls').read_text().strip(), '1')


    def simulator_log(self, *ends):
        """launchd_sim's lines of processes asked for at 10:13:06.304 that started at `ends`, as e2e/spawn_stall.py
        reads them."""
        lines = []
        for pid, end in enumerate(ends, 15845):
            service = '[user/501/com.apple.daemon%d [%d]:]' % (pid, pid)
            lines.append('2026-12-14 10:13:06.304 Df launchd_sim[12331:3af01fa] %s xpcproxy_sim spawned with pid %d' % (service, pid))
            lines.append('2026-12-14 10:%s Df launchd_sim[12331:3af1466] %s Successfully spawned daemon[%d] because xpc event' % (end, service, pid))
        (self.root/'stub/sim.log').write_text('\n'.join(lines) + '\n')
        return {'MUXIFY_E2E_SIM_LOG_FILE': str(self.root/'stub/sim.log')}

    def test_a_failure_in_a_stall_of_the_simulator_gets_a_second_try_and_a_pass_then_is_no_flake(self):
        (self.root/'stub/fails-1').write_text('')
        done, run = self.run_sh('jest:composer', env=self.simulator_log('14:33.905', '14:33.912', '14:34.100'))
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        row = json.loads((run/'results.json').read_text())[0]
        self.assertEqual((row['verdict'], row['cause']), ('PASS', 'the simulator started no process for 87 s'))
        self.assertIn('the simulator started no process for 87 s during the try', done.stdout)
        self.assertIn('the time of jest:composer is not judged', done.stdout)
        self.assertNotIn('FLAKY', done.stdout)

    def test_a_failure_with_one_slow_process_named_on_the_command_line_gets_no_second_try(self):
        (self.root/'stub/fails-1').write_text('')
        done, run = self.run_sh('jest:composer', env=self.simulator_log('14:33.905', '13:06.316', '13:06.330'))
        self.assertEqual(done.returncode, 1)
        self.assertEqual((self.root/'stub/calls').read_text().strip(), '1')


if __name__ == '__main__':
    unittest.main()
