"""Tests of e2e/timing.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

import timing

HERE = pathlib.Path(__file__).resolve().parent


class TimingTest(unittest.TestCase):
    def test_pace_judges_only_a_suite_with_a_limit_on_a_quiet_mac(self):
        self.assertEqual(timing.pace(61, 60, (1.0, 2.0), busy=8), 'SLOW')
        self.assertEqual(timing.pace(60, 60, (1.0, 2.0), busy=8), 'within')
        self.assertEqual(timing.pace(500, 60, (1.0, 9.5), busy=8), 'busy')
        self.assertIsNone(timing.pace(500, None, (1.0, 2.0), busy=8))

    def test_a_limit_is_half_again_the_median_of_three_or_more_passes(self):
        runs = pathlib.Path(tempfile.mkdtemp())
        for run, rows in {'a': [('tabs', 'PASS', 40), ('feed', 'PASS', 10)],
                          'b': [('tabs', 'PASS', 50), ('feed', 'FAIL', 99)],
                          'c': [('tabs', 'PASS', 61), ('feed', 'PASS', 12)]}.items():
            (runs/run).mkdir()
            (runs/run/'results.json').write_text(json.dumps(
                [{'suite': suite, 'verdict': verdict, 'seconds': str(seconds)} for suite, verdict, seconds in rows]))
        self.assertEqual(timing.passes([runs]), {'tabs': [40, 50, 61], 'feed': [10, 12]})
        self.assertEqual(timing.computed(timing.passes([runs]), {'feed': 30, 'gone': 5}),
                         {'feed': 30, 'gone': 5, 'tabs': 75})

    def test_each_line_of_a_suite_gets_the_seconds_since_its_start(self):
        source, sink, ticks = io.BytesIO(b'1/2  first\nok: one\n2/2  last'), io.BytesIO(), iter([100, 100.4, 103.9, 162])
        timing.stamp(source, sink, clock=lambda: next(ticks))
        self.assertEqual(sink.getvalue(), b'[  0s] 1/2  first\n[  3s] ok: one\n[ 62s] 2/2  last')

    def test_the_slowest_steps_are_the_longest_gaps_and_the_line_that_ended_each(self):
        log = '[  0s] 1/3  open\n[  2s] ok: open\nan unstamped line\n[ 50s] ok: restart\n[ 51s] 3/3  close\n[ 60s] ok: closed\n'
        self.assertEqual(timing.slowest(log, 2), [(48, 'ok: open', 'ok: restart'), (9, '3/3  close', 'ok: closed')])
        self.assertEqual(timing.slowest(''), [])

    def pace_cli(self, *args, scale=''):
        env = {**os.environ, 'MUXIFY_E2E_TIME_SCALE': scale}
        return subprocess.run([sys.executable, '-I', str(HERE/'timing.py'), 'pace', *args],
                              capture_output=True, text=True, env=env, check=True).stdout.splitlines()

    def test_the_cli_gives_the_verdict_then_the_line_and_scales_the_limit(self):
        suite, limit = next(iter(timing.limits().items()))
        over = str(limit + 1)
        verdict, line = self.pace_cli(suite, over, '0', '0')
        self.assertEqual(verdict, 'SLOW')
        self.assertIn('limit %gs (e2e/timing.json): a warning, the run does not fail' % limit, line)
        self.assertEqual(self.pace_cli(suite, over, '0', '0', scale='2'), ['within'])
        self.assertEqual(self.pace_cli('no-such-suite', '999', '0', '0'), ['-'])

    def test_each_limit_is_of_a_suite_that_runs(self):
        suites = subprocess.run(['bash', str(HERE/'run.sh'), '--list'], capture_output=True, text=True,
                                check=True).stdout.split()
        self.assertEqual([suite for suite in timing.limits() if suite not in suites], [])


if __name__ == '__main__':
    unittest.main()
