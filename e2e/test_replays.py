"""Tests of the replay files e2e/*.ad: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import re
import unittest

E2E = pathlib.Path(__file__).resolve().parent


class ReplaysTest(unittest.TestCase):
    def test_a_press_or_a_visible_check_by_label_also_names_the_role(self):
        """When agent-device reads the tree through XCTest, a container can have the label of the button in it, and a
        label alone then matches two elements."""
        bare = ['%s:%d: %s' % (path.name, number, line)
                for path in sorted(E2E.glob('*.ad'))
                for number, line in enumerate(path.read_text().splitlines(), 1)
                if re.match(r'(press|longpress|is "visible") "label=', line) and 'role=' not in line]
        self.assertEqual(bare, [])

    def test_a_suite_plays_a_replay_with_run_replay(self):
        """`agent-device test` ends the app when the file ends, so the next step and the evidence of a failure lose it."""
        wrong = ['%s:%d' % (path.name, number)
                 for path in sorted(E2E.glob('*.sh'))
                 for number, line in enumerate(path.read_text().splitlines(), 1)
                 if re.search(r'agent-device (test|replay)\b', line) and not line.lstrip().startswith('#')]
        self.assertEqual(wrong, [], 'use run_replay (e2e/lib/agent-device.sh)')

    def test_a_failing_suite_leaves_the_app_on_the_screen(self):
        """`agent-device close` ends the app, and e2e/sandbox.sh takes the picture and the tree after fail() and the
        suite's EXIT trap. With a close there, the evidence shows the Home Screen."""
        wrong = []
        for path in sorted(E2E.glob('*.sh')):
            if path.name == 'sandbox.sh':
                continue
            text = path.read_text()
            bodies = re.findall(r'^(?:fail|cleanup)\(\) \{(?:.*\}$|\n(?:.*\n)*?\}$)', text, re.M)
            bodies += re.findall(r'^ *trap .*$', text, re.M)
            wrong += [path.name for body in bodies if re.search(r'\b(agent-device|ad) close\b', body)]
        self.assertEqual(wrong, [], 'sandbox.sh closes the session after it kept the evidence')


if __name__ == '__main__':
    unittest.main()
