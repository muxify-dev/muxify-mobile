"""Tests of e2e/escapes.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import tempfile
import unittest

import escapes

OPEN = '''  // escape date: 2026-12-05
  // escape bug: the Title Sheet lists a closed Tab
  //   until the app restarts
  // escape found: user
  // escape layer: unit
  // escape state: open
'''


class EscapesTest(unittest.TestCase):
    def tree(self, files):
        root = pathlib.Path(tempfile.mkdtemp())
        for name, text in files.items():
            (root/name).parent.mkdir(parents=True, exist_ok=True)
            (root/name).write_text(text)
        return root

    def test_an_open_record_on_an_expected_failure_passes_and_reads_each_field(self):
        root = self.tree({'src/tabs.test.ts': "describe('x', () => {\n" + OPEN + "  it.failing('drops it', () => {});\n});\n"})
        [(record, problems)] = escapes.records(root)
        self.assertEqual(problems, [])
        self.assertEqual(record['where'], 'src/tabs.test.ts:2')
        self.assertEqual(record['bug'], 'the Title Sheet lists a closed Tab until the app restarts')
        self.assertEqual(escapes.problems(root), [])

    def test_an_open_record_on_a_plain_or_skipped_test_fails(self):
        for call in ("it('drops it'", "it.skip('drops it'", "test('drops it'"):
            root = self.tree({'src/tabs.test.tsx': OPEN + call + ', () => {});\n'})
            [problem] = escapes.problems(root)
            self.assertIn('it is open, so its test must be it.failing( or test.failing(', problem)

    def test_a_fixed_record_on_an_expected_failure_fails(self):
        root = self.tree({'src/tabs.test.ts': OPEN.replace('open', 'fixed') + "test.failing('x', () => {});\n"})
        self.assertIn('it is fixed, so its test must be a plain', escapes.problems(root)[0])

    def test_an_expected_failure_with_no_record_fails(self):
        root = self.tree({'src/tabs.test.ts': "it('a', () => {});\n\nit.failing('b', () => {});\n"})
        self.assertEqual(escapes.problems(root), [
            'The escape record at src/tabs.test.ts:3: this .failing test has no open escape record just above it. '
            'Write the record, or make the test pass.'])

    def test_a_record_with_a_bad_field_or_no_test_fails(self):
        bad = OPEN.replace('user', 'chat').replace('unit', 'vibes').replace('2026-12-05', 'today')
        root = self.tree({'src/a.test.ts': bad + "it.failing('x', () => {});\n", 'src/b.test.ts': OPEN + '\nconst x = 1;\n'})
        problems = escapes.problems(root)
        self.assertIn("The escape record at src/a.test.ts:1: its found is 'chat', not one of full-run, review, user.",
                      problems)
        self.assertIn("The escape record at src/a.test.ts:1: its layer is 'vibes', not one of lint, unit, contract, "
                      "harness, e2e, live.", problems)
        self.assertIn("The escape record at src/a.test.ts:1: its date 'today' is not YYYY-MM-DD.", problems)
        self.assertIn('The escape record at src/b.test.ts:1: it is not just above an it( or test( call.', problems)

    def test_an_e2e_suite_has_an_open_record_anywhere_in_its_file(self):
        record = OPEN.replace('  //', '#').replace('found: user', 'found: full-run').replace('layer: unit', 'layer: e2e')
        record += '# escape fails: the closed Tab still shows\n'
        root = self.tree({'e2e/tabs.sh': '#!/bin/bash\n' + record + 'set -u\n', 'e2e/other.sh': '#!/bin/bash\n'})
        self.assertEqual(escapes.problems(root), [])
        self.assertEqual(escapes.open_record(root, 'tabs')['where'], 'e2e/tabs.sh:2')
        self.assertIsNone(escapes.open_record(root, 'other'))
        fixed = self.tree({'e2e/tabs.sh': record.replace('state: open', 'state: fixed')})
        self.assertIsNone(escapes.open_record(fixed, 'tabs'))

    def test_an_open_e2e_record_needs_the_text_of_its_failure(self):
        record = OPEN.replace('  //', '#').replace('found: user', 'found: full-run').replace('layer: unit', 'layer: e2e')
        root = self.tree({'e2e/tabs.sh': record})
        self.assertEqual(escapes.problems(root), ['The escape record at e2e/tabs.sh:1: it is open, so it needs `fails`: '
                                                  'text of the FAIL: line that the bug gives.'])
        self.assertEqual(escapes.problems(self.tree({'e2e/tabs.sh': record.replace('state: open', 'state: fixed')})), [])

    def test_only_the_failure_that_the_record_names_is_expected(self):
        record = OPEN.replace('  //', '#').replace('found: user', 'found: full-run').replace('layer: unit', 'layer: e2e')
        root = self.tree({'e2e/tabs.sh': record + '# escape fails: the closed Tab still shows\n'})
        self.assertEqual(escapes.problems(root), [])
        found = escapes.open_record(root, 'tabs')
        self.assertTrue(escapes.expected(found, '[  3s] == 2  close\n[ 25s] FAIL: the closed Tab still shows on the Sheet\n'))
        self.assertFalse(escapes.expected(found, '[ 25s] FAIL: could not open the Title Sheet\n'))
        self.assertFalse(escapes.expected(found, '[ 25s] note: the closed Tab still shows\n'))

    def test_the_report_groups_by_layer(self):
        root = self.tree({'src/a.test.ts': OPEN + "it.failing('x', () => {});\n",
                          'e2e/b.sh': OPEN.replace('  //', '#').replace('unit', 'e2e').replace('open', 'fixed')})
        self.assertEqual(escapes.report(root).splitlines()[0], 'unit: 1 (1 open)')
        self.assertIn('e2e: 1 (0 open)', escapes.report(root))

    def test_the_repository_passes(self):
        self.assertEqual(escapes.problems(), [])


if __name__ == '__main__':
    unittest.main()
