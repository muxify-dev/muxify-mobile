"""Tests of scripts/ios-sim on a simulator that the caller reserved, with a stub of xcrun: python3 -I -m unittest
discover -s scripts -p 'test_*.py'"""

import json
import os
import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent/'ios-sim'
TYPE = 'com.apple.CoreSimulator.SimDeviceType.'
DEVICES = {'devices': {'iOS-27-3': [
    {'udid': 'PHONE-2', 'name': 'iPhone 17 #2', 'isAvailable': True, 'deviceTypeIdentifier': TYPE + 'iPhone-17'},
    {'udid': 'PAD', 'name': 'iPad', 'isAvailable': True, 'deviceTypeIdentifier': TYPE + 'iPad-Pro-11-inch-M5-12GB'}]}}


class GivenSimulator(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = pathlib.Path(folder.name)
        (self.tmp/'devices.json').write_text(json.dumps(DEVICES))
        # Only the list of devices and the boot are here, so a claim of the shared simulator fails the test.
        (self.tmp/'xcrun').write_text(
            '#!/bin/bash\ncase "$*" in\n  "simctl list devices -j") cat "%s/devices.json" ;;\n'
            '  "simctl bootstatus "*) echo "$3" >>"%s/booted" ;;\n  *) exit 9 ;;\nesac\n' % (self.tmp, self.tmp))
        (self.tmp/'xcrun').chmod(0o755)

    def ios_sim(self, udid, *arguments):
        env = {**os.environ, 'PATH': '%s:%s' % (self.tmp, os.environ['PATH']), 'SIMULATOR_UDID': udid}
        return subprocess.run([str(SCRIPT), *arguments], capture_output=True, text=True, env=env)

    def test_run_boots_the_given_simulator_and_runs_the_command_on_it(self):
        done = self.ios_sim('PHONE-2', 'run', 'iphone', '--', 'sh', '-c', 'echo "on $SIMULATOR_UDID"; exit 7')
        self.assertEqual((done.returncode, done.stdout), (7, 'on PHONE-2\n'))
        self.assertEqual((self.tmp/'booted').read_text(), 'PHONE-2\n')

    def test_udid_prints_the_given_simulator(self):
        self.assertEqual(self.ios_sim('PAD', 'udid', 'ipad').stdout, 'PAD\n')

    def test_claim_and_release_leave_the_given_simulator_to_its_caller(self):
        self.assertEqual(self.ios_sim('PHONE-2', 'claim', 'iphone').returncode, 0)
        self.assertEqual(self.ios_sim('PHONE-2', 'release', 'iphone').returncode, 0)

    def test_a_simulator_of_the_other_kind_or_an_unknown_one_runs_nothing(self):
        for udid in ('PAD', 'GONE'):
            done = self.ios_sim(udid, 'run', 'iphone', '--', 'echo', 'ran')
            self.assertEqual((done.returncode, done.stdout), (2, ''))
            self.assertIn('not an available iphone simulator', done.stderr)


if __name__ == '__main__':
    unittest.main()
