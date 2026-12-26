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


if __name__ == '__main__':
    unittest.main()
