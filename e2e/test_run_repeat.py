"""Tests of `e2e/run.sh --repeat`, on a copy of e2e/ with a stub of pnpm, so that a jest: suite needs no simulator:
python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

E2E = pathlib.Path(__file__).resolve().parent

# The stub passes, except that the run listed in $TMP/fails-<n> fails: n counts the calls of the stub.
PNPM = '''#!/bin/bash
n=$(( $(cat "$STUB_DIR/calls" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$STUB_DIR/calls"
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
        self.addCleanup(shutil.rmtree, self.root, True)

    def run_sh(self, *args):
        env = {**os.environ, 'PATH': '%s:%s' % (self.root/'bin', os.environ['PATH']), 'STUB_DIR': str(self.root/'stub'),
               'MUXIFY_E2E_SEED': '1'}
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


if __name__ == '__main__':
    unittest.main()
