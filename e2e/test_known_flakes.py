"""Tests of e2e/known_flakes.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import datetime
import pathlib
import tempfile
import unittest

import known_flakes

TODAY = datetime.date(2026, 12, 5)
RECORD = '''# known-flake symptom: no "the sheet's rows"
# known-flake cause: the Host Server reads the Tabs on its next poll
#   of tmux, which can come late on a busy Mac
# known-flake certainty: likely
# known-flake remedy: run it again; when it fails twice, the push is broken
# known-flake reruns: 1
# known-flake seen: 2026-12-01 run 20261201T101010Z
# known-flake issue: #168
'''
# The record as comment lines of a .ts check: only the comment mark changes, not the issue's #.
TS_RECORD = RECORD.replace('\n#', '\n//').replace('# known', '// known', 1)


def fields(record):
    return {name: value for name, value in record.items() if name != 'where'}


class KnownFlakesTest(unittest.TestCase):
    def tree(self, files):
        root = pathlib.Path(tempfile.mkdtemp())
        (root/'e2e/lib').mkdir(parents=True)
        for name, text in files.items():
            (root/'e2e'/name).write_text(text)
        return root

    def test_a_record_reads_each_field_and_the_lines_that_go_on(self):
        root = self.tree({'tabs.sh': '#!/bin/bash\n\n' + RECORD + 'set -u\n'})
        [record] = known_flakes.records_in(root/'e2e/tabs.sh', root)
        self.assertEqual(record['where'], 'e2e/tabs.sh:3')
        self.assertEqual(record['cause'], 'the Host Server reads the Tabs on its next poll of tmux, which can come late '
                                          'on a busy Mac')
        self.assertEqual(known_flakes.problems_of(fields(record), TODAY), [])

    def test_a_ts_record_uses_slashes(self):
        root = self.tree({'feed.test.ts': TS_RECORD})
        [record] = known_flakes.records_in(root/'e2e/feed.test.ts', root)
        self.assertEqual(record['reruns'], '1')

    def test_the_lint_names_each_bad_field(self):
        record = {'symptom': '(', 'cause': 'x', 'certainty': 'sure', 'remedy': '', 'reruns': '3',
                  'seen': 'yesterday', 'issue': '168', 'owner': 'me'}
        self.assertEqual(known_flakes.problems_of(record, TODAY), [
            'it has no remedy',
            'owner is not a field',
            'its symptom is not a regular expression: missing ), unterminated subpattern at position 0',
            "its certainty is 'sure', not one of known, likely, guess",
            "its reruns is '3', not one of 1, 2",
            "its issue '168' is not \"#<number>\"",
            "its seen 'yesterday' is not \"<YYYY-MM-DD> <evidence>\"",
        ])

    def test_a_record_with_no_issue_fails(self):
        record = fields(known_flakes.records_in(self.write(RECORD.replace('# known-flake issue: #168\n', '')),
                                                self.root)[0])
        self.assertEqual(known_flakes.problems_of(record, TODAY), ['it has no issue'])

    def test_a_record_not_seen_for_30_days_fails(self):
        record = fields(known_flakes.records_in(self.write(RECORD), self.root)[0])
        self.assertEqual(known_flakes.problems_of(record, datetime.date(2026, 12, 31)), [])
        [problem] = known_flakes.problems_of(record, datetime.date(2027, 1, 1))
        self.assertTrue(problem.startswith('it was last seen on 2026-12-01, more than 30 days ago'))

    def write(self, text):
        self.root = self.tree({'tabs.sh': text})
        return self.root/'e2e/tabs.sh'

    def test_a_failure_matches_the_suites_own_record_then_the_harness(self):
        launch = RECORD.replace('no "the sheet\'s rows"', 'the app never launched')
        root = self.tree({'tabs.sh': RECORD, 'other.sh': '', 'sandbox.sh': launch})
        log = 'wait_until: no "the sheet\'s rows" after 25s × 1\n'
        self.assertEqual(known_flakes.match(root, 'tabs', log, today=TODAY)['where'], 'e2e/tabs.sh:1')
        self.assertIsNone(known_flakes.match(root, 'other', log, today=TODAY))
        self.assertEqual(known_flakes.match(root, 'other', 'FAIL: the app never launched', today=TODAY)['where'], 'e2e/sandbox.sh:1')

    def test_a_jest_check_finds_its_file(self):
        root = self.tree({'feed.test.ts': TS_RECORD})
        log = 'no "the sheet\'s rows"'
        self.assertEqual(known_flakes.match(root, 'jest:feed', log, today=TODAY)['where'], 'e2e/feed.test.ts:1')

    def test_a_record_with_a_bad_field_excuses_nothing(self):
        root = self.tree({'tabs.sh': RECORD.replace('reruns: 1', 'reruns: 5')})
        self.assertIsNone(known_flakes.match(root, 'tabs', 'no "the sheet\'s rows"', today=TODAY))
        self.assertEqual(len(known_flakes.problems(root, TODAY)), 1)

    def test_the_repository_passes(self):
        self.assertEqual(known_flakes.problems(), [])


if __name__ == '__main__':
    unittest.main()
