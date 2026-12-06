"""Tests of e2e/native_build.py: python3 -I -m unittest discover -s e2e -p 'test_*.py'"""

import pathlib
import tempfile
import unittest

import native_build

UDID = 'AAAA-1111'


class NativeBuildTest(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        self.records = self.tmp/'state/native-builds.json'
        self.app = self.tmp/'muxify.app'
        (self.app/'Frameworks').mkdir(parents=True)
        (self.app/'muxify.debug.dylib').write_bytes(b'native code 1')
        (self.app/'Frameworks/React.framework').write_bytes(b'react')

    def test_the_recorded_build_on_the_same_native_code_passes(self):
        native_build.record(self.records, UDID, 'f1', self.app)
        self.assertIsNone(native_build.problem(self.records, UDID, 'f1', self.app))

    def test_a_change_of_native_code_since_the_build_fails(self):
        native_build.record(self.records, UDID, 'f1', self.app)
        found = native_build.problem(self.records, UDID, 'f2', self.app)
        self.assertIn('a build of other native code (fingerprint f1, this checkout f2)', found)

    def test_an_app_that_another_checkout_installed_over_the_recorded_one_fails(self):
        native_build.record(self.records, UDID, 'f1', self.app)
        (self.app/'muxify.debug.dylib').write_bytes(b'native code 2')
        self.assertIn('not the build that was recorded', native_build.problem(self.records, UDID, 'f1', self.app))

    def test_no_record_or_no_app_fails(self):
        self.assertIn('no record of the build', native_build.problem(self.records, UDID, 'f1', self.app))
        self.assertIn('no dev.muxify.app on the simulator', native_build.problem(self.records, UDID, 'f1', None))

    def test_a_record_of_one_simulator_keeps_the_others(self):
        native_build.record(self.records, 'BBBB-2222', 'f0', self.app)
        native_build.record(self.records, UDID, 'f1', self.app)
        self.assertIsNone(native_build.problem(self.records, 'BBBB-2222', 'f0', self.app))
        self.assertIsNone(native_build.problem(self.records, UDID, 'f1', self.app))


if __name__ == '__main__':
    unittest.main()
