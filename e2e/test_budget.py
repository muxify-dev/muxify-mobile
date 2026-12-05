"""Tests of e2e/budget.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import json
import pathlib
import tempfile
import unittest

import budget

SUITE = '#!/bin/bash\n%s\n[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" "$0"\n'
ENTRY = {'seam:tmux': {'limit': 1, 'proves': 'A change in tmux reaches the app'}}


class BudgetTest(unittest.TestCase):
    def tree(self, files, catalogue=ENTRY, checks=None, backlog=()):
        root = pathlib.Path(tempfile.mkdtemp())
        (root/'e2e').mkdir()
        (root/'package.json').write_text(json.dumps({'scripts': {'e2e': 'bash e2e/sandbox.sh agent-device test ./e2e/a.ad'}}))
        for name, text in files.items():
            (root/'e2e'/name).write_text(text)
        (root/'e2e/catalogue.json').write_text(json.dumps(catalogue))
        (root/'e2e/budget.json').write_text(json.dumps({'checks': len(files) if checks is None else checks,
                                                         'backlog': list(backlog)}))
        return root

    def test_a_check_of_each_kind_that_names_its_entry_passes(self):
        catalogue = {**ENTRY, 'journey:phone': {'limit': 2, 'proves': 'A link opens on the phone'}}
        root = self.tree({'tmux.sh': SUITE % '# e2e: seam:tmux', 'feed.test.ts': '// e2e: journey:phone\n',
                          'a.ad': '# e2e: journey:phone\n'}, catalogue)
        self.assertEqual(budget.checks(root), ['tmux.sh', 'feed.test.ts', 'a.ad'])
        self.assertEqual(budget.problems(root), [])

    def test_a_script_that_is_no_suite_and_a_test_that_its_suite_runs_are_no_checks(self):
        root = self.tree({'tmux.sh': SUITE % '# e2e: seam:tmux', 'wait.sh': '# e2e: seam:tmux\n',
                          'tmux.test.ts': '', 'b.ad': ''}, checks=1)
        self.assertEqual(budget.checks(root), ['tmux.sh'])

    def test_a_check_with_no_entry_fails_and_names_the_fix(self):
        problems = budget.problems(self.tree({'tmux.sh': SUITE % '# e2e: seam:tmux', 'new.sh': SUITE % ''}))
        self.assertEqual(len(problems), 1)
        self.assertIn('e2e/new.sh names 0 catalogue entries', problems[0])

    def test_an_entry_that_is_not_in_the_catalogue_fails(self):
        problems = budget.problems(self.tree({'tmux.sh': SUITE % '# e2e: seam:tmux', 'x.sh': SUITE % '# e2e: seam:x'}))
        self.assertEqual(problems, ['e2e/x.sh names seam:x, which is not in e2e/catalogue.json. Use an entry of the '
                                    'catalogue, or add the entry with its limit in this change.'])

    def test_an_entry_over_its_limit_fails(self):
        problems = budget.problems(self.tree({'a.sh': SUITE % '# e2e: seam:tmux', 'b.sh': SUITE % '# e2e: seam:tmux'}))
        self.assertEqual(len(problems), 1)
        self.assertIn('seam:tmux has 2 checks and its limit is 1', problems[0])

    def test_an_entry_with_no_check_a_bad_kind_or_no_limit_fails(self):
        catalogue = {**ENTRY, 'seam:idle': {'limit': 1, 'proves': 'x'}, 'screen:x': {'limit': 1, 'proves': 'x'},
                     'seam:bare': {'proves': 'x'}}
        problems = budget.problems(self.tree({'tmux.sh': SUITE % '# e2e: seam:tmux'}, catalogue))
        self.assertTrue(any(p.startswith('screen:x in e2e/catalogue.json does not start with a kind') for p in problems))
        self.assertTrue(any(p.startswith('seam:bare in e2e/catalogue.json needs a limit') for p in problems))
        self.assertTrue(any(p.startswith('seam:idle in e2e/catalogue.json has no check') for p in problems))

    def test_the_count_must_equal_the_budget_both_ways(self):
        files = {'tmux.sh': SUITE % '# e2e: seam:tmux'}
        self.assertIn('There are 1 e2e checks and the budget is 0', budget.problems(self.tree(files, checks=0))[0])
        self.assertIn('Set checks to 1', budget.problems(self.tree(files, checks=2))[0])

    def test_the_backlog_excuses_a_check_with_no_entry_and_only_goes_down(self):
        files = {'tmux.sh': SUITE % '# e2e: seam:tmux', 'old.sh': SUITE % ''}
        self.assertEqual(budget.problems(self.tree(files, backlog=['old.sh'])), [])
        problems = budget.problems(self.tree(files, backlog=['old.sh', 'tmux.sh', 'gone.sh']))
        self.assertEqual(problems, [
            'tmux.sh names seam:tmux and is still in the backlog of e2e/budget.json. Remove it from the backlog.',
            'gone.sh is in the backlog of e2e/budget.json but is no check. Remove it from the backlog.',
            'seam:tmux in e2e/catalogue.json has no check. Remove the entry, or name it in the check that proves it.',
        ])

    def test_a_seed_gives_the_same_order_and_a_speed_suite_goes_last(self):
        catalogue = {**ENTRY, 'perf:scroll': {'limit': 1, 'proves': 'A long list scrolls at 60 fps'},
                     'journey:phone': {'limit': 2, 'proves': 'x'}}
        files = {name + '.sh': SUITE % '# e2e: seam:tmux' for name in 'abcdefgh'}
        files.update({'scroll.sh': SUITE % '# e2e: perf:scroll', 'feed.test.ts': '// e2e: journey:phone\n',
                      'a.ad': '# e2e: journey:phone\n'})
        root = self.tree(files, catalogue)
        suites = list('abcdefgh') + ['scroll', 'jest:feed', 'ad-bundle']
        first = budget.order(root, suites, '1')
        self.assertEqual(first, budget.order(root, suites, '1'))
        self.assertNotEqual(first, budget.order(root, suites, '2'))
        self.assertEqual(sorted(first), sorted(suites))
        self.assertEqual(first[-1], 'scroll')

    def test_the_repository_passes(self):
        self.assertEqual(budget.problems(), [])


if __name__ == '__main__':
    unittest.main()
