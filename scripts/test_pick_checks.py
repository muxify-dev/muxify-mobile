"""Tests of scripts/pick-checks, on this repository's own suites: python3 -I -m unittest discover -s scripts
-p 'test_*.py'"""

import pathlib
import subprocess
import unittest

SCRIPT = pathlib.Path(__file__).resolve().with_name('pick-checks')


class PickChecksTest(unittest.TestCase):
    def pick(self, *files):
        return subprocess.run([str(SCRIPT), *files], capture_output=True, text=True, check=True).stdout.splitlines()

    def test_a_document_needs_only_the_local_check(self):
        self.assertEqual(self.pick('README.md'), ['make local-check'])

    def test_a_source_file_gets_its_suites_and_its_unit_tests_as_commands(self):
        checks = self.pick('src/components/key-row.tsx')
        self.assertEqual(checks[0], 'make local-check')
        self.assertTrue(any(check.startswith('scripts/ios-sim run iphone -- bash e2e/run.sh ') and 'ls-round-trip' in check
                            for check in checks), checks)
        self.assertIn('pnpm exec jest --findRelatedTests src/components/key-row.tsx', checks)

    def test_a_changed_suite_also_gets_its_five_runs(self):
        self.assertIn('scripts/ios-sim run iphone -- env MUXIFY_E2E_TIME_SCALE=2 bash e2e/run.sh --repeat 5 ls-round-trip',
                      self.pick('e2e/ls-round-trip.sh'))

    def test_a_native_change_builds_the_app_before_the_suites(self):
        checks = self.pick('app.json')
        self.assertEqual(checks[1], 'scripts/ios-sim run iphone -- bash scripts/build-app.sh')
        self.assertIn('e2e/run.sh', checks[2])

    def test_a_file_that_no_suite_proves_is_unmapped(self):
        self.assertIn('UNMAPPED src/nobody-proves-this.ts', self.pick('src/nobody-proves-this.ts'))

    def test_the_stored_data_of_the_phone_lands_alone_after_every_suite(self):
        checks = self.pick('src/storage/device-store.ts')
        self.assertEqual(checks[-3:], ['LANDS-ALONE src/storage/device-store.ts',
                                       'scripts/ios-sim run iphone -- bash e2e/run.sh',
                                       'scripts/ios-sim run ipad -- bash e2e/run.sh'])


if __name__ == '__main__':
    unittest.main()
