"""Tests of scripts/check_clock.py: python3 -I -m unittest discover -s scripts -p 'test_*.py'"""

import pathlib
import tempfile
import unittest

import check_clock


class ClockLintTest(unittest.TestCase):
    def tree(self, files):
        root = pathlib.Path(tempfile.mkdtemp())
        for name, text in files.items():
            (root/name).parent.mkdir(parents=True, exist_ok=True)
            (root/name).write_text(text)
        return root

    def test_each_direct_read_of_time_in_app_code_counts(self):
        root = self.tree({'src/a.ts': 'const t = Date.now();\nconst d = new Date();\nsetTimeout(f, 1);\n'
                                      'setInterval(f, 1);\nperformance.now();\n'})
        self.assertEqual(check_clock.counts(root), {'src/a.ts': [1, 2, 3, 4, 5]})

    def test_the_clock_tests_comments_parsing_and_marked_reads_do_not_count(self):
        root = self.tree({
            'src/lib/clock.ts': 'Date.now();\n', 'src/lib/test-clock.ts': 'setTimeout(f);\n',
            'src/test-support/fake.ts': 'Date.now();\n', 'src/a.test.tsx': 'Date.now();\n',
            'src/b.ts': '// Date.now() is not read here\n * setTimeout( in a doc\nnew Date(at);\nclock.setTimeout(f);\n'
                        'Date.now(); // clock: the time stamp of a log line\n// clock: an id, not a wait\nDate.now();\n',
        })
        self.assertEqual(check_clock.counts(root), {})

    def test_a_direct_read_fails_and_names_the_fix(self):
        root = self.tree({'src/a.ts': 'Date.now();\nDate.now();\n', 'src/b.ts': ''})
        self.assertEqual(check_clock.problems(root), [
            "src/a.ts reads time directly at line 1, 2. Take a Clock (src/lib/clock.ts), with systemClock as the "
            "default, and use the test clock in its test. When the read must stay, say why with a '// clock:' comment.",
        ])

    def test_the_repository_passes(self):
        self.assertEqual(check_clock.problems(), [])


if __name__ == '__main__':
    unittest.main()
