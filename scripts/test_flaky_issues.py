"""Tests of scripts/flaky_issues.py: python3 -I -m unittest discover -s scripts -p 'test_*.py'. gh is a stub on PATH.
It answers `issue list` and `label list` from files, and logs every call."""

import contextlib
import io
import json
import os
import pathlib
import tempfile
import unittest

import flaky_issues

GH = '''#!/bin/sh
echo "gh $*" >>"$TMP/calls.txt"
case "$*" in
  *"issue list"*) cat "$TMP/issues.json";;
  *"label list"*) cat "$TMP/labels.json";;
esac
'''
SYMPTOM = 'FAIL: the sheet did not open'


def marker(check, **state):
    seen = dict(date='2026-12-01', run='r0', commit='a' * 40)
    return flaky_issues.body_of(check, dict(dict(first=seen, last=seen, times=1, symptom='old symptom'), **state))


class FlakyIssueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.tmp = pathlib.Path(self.temp.name)
        bin = self.tmp/'bin'
        bin.mkdir()
        (bin/'gh').write_text(GH)
        (bin/'gh').chmod(0o755)
        old = os.environ.copy()
        os.environ.update(PATH='%s:%s' % (bin, old['PATH']), TMP=str(self.tmp))
        self.addCleanup(lambda: (os.environ.clear(), os.environ.update(old)))
        self.issues([])
        (self.tmp/'labels.json').write_text('[{"name": "flaky"}]')

    def issues(self, rows):
        (self.tmp/'issues.json').write_text(json.dumps(rows))

    def report(self, flaky, suites=('header',), unlimited=False, dry=True):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            flaky_issues.report(flaky_issues.Gh('', dry), flaky, set(suites), 'b' * 40, '2026-12-08', unlimited)
        return buffer.getvalue()

    def calls(self):
        path = self.tmp/'calls.txt'
        return path.read_text() if path.exists() else ''

    def write_run(self, run, rows, log=None):
        folder = self.tmp/'tree/build/e2e/runs'/run
        folder.mkdir(parents=True)
        (folder/'results.json').write_text(json.dumps(rows))
        for name, text in (log or {}).items():
            (folder/name).write_text(text)

    def test_a_flaky_suite_without_an_issue_opens_one(self):
        out = self.report({'header': (SYMPTOM, 'r1')})
        self.assertIn("would run: gh issue create --title 'Flaky: header' --label flaky", out)
        self.assertIn('<!-- muxify-flaky: header -->', out)
        self.assertIn('Times seen: 1', out)
        self.assertNotIn('label create', out)
        self.assertNotIn('issue create', self.calls())

    def test_the_label_is_created_when_missing(self):
        (self.tmp/'labels.json').write_text('[]')
        out = self.report({'header': (SYMPTOM, 'r1')})
        self.assertLess(out.index('label create flaky'), out.index('issue create'))

    def test_an_open_issue_gets_a_new_body_and_no_comment(self):
        self.issues([dict(number=7, state='OPEN', body=marker('header'))])
        out = self.report({'header': ('a new symptom', 'r1')})
        self.assertIn('issue edit 7 --body', out)
        self.assertIn('Times seen: 2', out)
        self.assertIn('First seen: 2026-12-01, run `r0`', out)
        self.assertIn('Last seen: 2026-12-08, run `r1`', out)
        self.assertIn('old symptom', out)
        self.assertNotIn('a new symptom', out)
        for word in ('--comment', 'reopen', 'issue create', 'issue close'):
            self.assertNotIn(word, out)

    def test_the_same_run_counts_once(self):
        seen = dict(date='2026-12-08', run='r1', commit='b' * 40)
        self.issues([dict(number=7, state='OPEN', body=marker('header', last=seen, times=3))])
        self.assertEqual(self.report({'header': (SYMPTOM, 'r1')}), '')

    def test_a_closed_issue_is_reopened_with_one_comment(self):
        self.issues([dict(number=7, state='CLOSED', body=marker('header'))])
        out = self.report({'header': (SYMPTOM, 'r1')})
        self.assertIn('issue edit 7', out)
        self.assertIn('issue reopen 7 --comment', out)
        self.assertIn('came back', out)
        self.assertEqual(out.count('--comment'), 1)

    def test_a_passed_suite_closes_nothing(self):
        self.issues([dict(number=7, state='OPEN', body=marker('header'))])
        self.assertEqual(self.report({}, unlimited=True), '')

    def test_a_gone_suite_closes_its_issue_only_in_an_unlimited_run(self):
        self.issues([dict(number=8, state='OPEN', body=marker('gone')), dict(number=9, state='CLOSED', body=marker('gone2'))])
        self.assertEqual(self.report({}), '')
        out = self.report({}, unlimited=True)
        self.assertIn('issue close 8 --comment', out)
        self.assertNotIn('close 9', out)

    def test_an_issue_without_a_marker_is_not_ours(self):
        self.issues([dict(number=3, state='OPEN', body='no marker')])
        self.assertEqual(self.report({}, unlimited=True), '')

    def test_flaky_suites_come_from_the_results_with_the_first_failure(self):
        self.write_run('r1', [dict(suite='header', verdict='FLAKY'), dict(suite='go-to', verdict='PASS')],
                       {'header.log': 'noise\nFAIL: the sheet did not open\nmore\n'})
        self.write_run('r2', [dict(suite='header', verdict='FLAKY'), dict(suite='jest:composer', verdict='FLAKY')],
                       {'jest-composer.log': 'FAIL a jest line\n'})
        runs = [('iphone', '0', 'r1', json.loads((self.tmp/'tree/build/e2e/runs/r1/results.json').read_text())),
                ('ipad', '0', 'r2', json.loads((self.tmp/'tree/build/e2e/runs/r2/results.json').read_text()))]
        self.assertEqual(flaky_issues.flaky_suites(runs, self.tmp/'tree'),
                         {'header': ('FAIL: the sheet did not open', 'r1'), 'jest:composer': ('FAIL a jest line', 'r2')})

    def test_only_a_failed_suite_a_failed_build_or_a_missing_result_fails_the_run(self):
        flaky, failed = [dict(verdict='FLAKY'), dict(verdict='XFAIL'), dict(verdict='PASS')], [dict(verdict='FAIL')]
        self.assertFalse(flaky_issues.run_failed([('iphone', '0', 'r1', flaky)]))
        self.assertTrue(flaky_issues.run_failed([('iphone', '0', 'r1', flaky + failed)]))
        self.assertTrue(flaky_issues.run_failed([('iphone', '1', 'none', None)]))
        self.assertTrue(flaky_issues.run_failed([('ipad', 'lease', 'none', None)]))
        self.assertTrue(flaky_issues.run_failed([('iphone', '0', 'r1', None)]))

    def test_a_tool_suite_does_not_fail_the_run_and_is_counted_once_for_each_suite(self):
        rows = [dict(suite='chat-view-keys', verdict='TOOL', cause='the agent-device runner crashed'),
                dict(suite='chat-approvals', verdict='TOOL', cause='the agent-device runner could not clear a text field'),
                dict(suite='header', verdict='PASS')]
        runs = [('iphone', '0', 'r1', rows), ('iphone', '0', 'r2', rows[:1])]
        self.assertFalse(flaky_issues.run_failed(runs))
        failures = flaky_issues.tool_failures(runs)
        self.assertEqual(len(failures), 3)
        for _ in range(2):  # a report that runs again adds nothing
            kept = flaky_issues.record_tool_failures(self.tmp, failures)
        self.assertEqual(len(kept), 3)
        self.assertEqual(flaky_issues.tool_counts(kept), [
            'TOOL: 2 x chat-view-keys: the agent-device runner crashed',
            'TOOL: 1 x chat-approvals: the agent-device runner could not clear a text field'])

    def test_a_real_run_calls_gh_for_writes(self):
        self.report({'header': (SYMPTOM, 'r1')}, dry=False)
        self.assertIn('issue create --title Flaky: header --label flaky --body', self.calls())


if __name__ == '__main__':
    unittest.main()
