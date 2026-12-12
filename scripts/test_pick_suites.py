"""Tests of .claude/skills/verify/scripts/pick-suites.py, on a tree of fake suites: python3 -I -m unittest discover -s
scripts -p 'test_*.py'"""

import contextlib
import importlib.util
import io
import pathlib
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent/'.claude/skills/verify/scripts/pick-suites.py'
spec = importlib.util.spec_from_file_location('pick_suites', SCRIPT)
pick = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pick)

SUITES = ['ls-round-trip', 'header', 'edge-drawer', 'jest:composer']


class PickSuitesTest(unittest.TestCase):
    def setUp(self):
        root = pathlib.Path(tempfile.mkdtemp())
        e2e = root/'e2e'
        (e2e/'edge-drawer').mkdir(parents=True)
        (e2e/'ls-round-trip.sh').write_text('# e2e proves: `src/home/*`\n')
        (e2e/'header.sh').write_text('# e2e proves: `src/header/*`\n')
        (e2e/'edge-drawer.sh').write_text('# e2e device: ipad\n# e2e proves: `src/drawer/*`\n')
        (e2e/'composer.test.ts').write_text('// e2e proves: `src/composer/*`\n')
        self.patches = [(pick, 'E2E', e2e), (pick, 'every_suite', lambda: SUITES)]
        self.saved = [(obj, name, getattr(obj, name)) for obj, name, _ in self.patches]
        for obj, name, value in self.patches:
            setattr(obj, name, value)

    def tearDown(self):
        for obj, name, value in self.saved:
            setattr(obj, name, value)

    def run_pick(self, *paths):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(pick.main(list(paths)), 0)
        return out.getvalue().splitlines()

    def repeat_lines(self, *paths):
        return [line for line in self.run_pick(*paths) if line.startswith('repeat ')]

    def test_a_suite_the_branch_changed_gets_a_command_of_five_runs_under_load(self):
        self.assertEqual(self.repeat_lines('e2e/header.sh'), [
            'repeat iphone: changed suites, 5 runs each: scripts/ios-sim run iphone -- env MUXIFY_E2E_TIME_SCALE=2 '
            'bash e2e/run.sh --repeat 5 header'])

    def test_a_suite_that_only_a_source_file_picked_gets_no_repeat_line(self):
        self.assertEqual(self.repeat_lines('src/header/Title.tsx'), [])
        self.assertIn('iphone: scripts/ios-sim run iphone -- bash e2e/run.sh header ls-round-trip', self.run_pick('src/header/Title.tsx'))

    def test_a_file_under_the_folder_of_a_suite_changes_that_suite(self):
        lines = self.repeat_lines('e2e/edge-drawer/EdgeTests.swift', 'e2e/edge-drawer/fixture.json')
        self.assertEqual(len(lines), 1)
        self.assertIn('scripts/ios-sim run ipad -- env MUXIFY_E2E_TIME_SCALE=2 bash e2e/run.sh --repeat 5 edge-drawer', lines[0])

    def test_a_suite_is_in_the_picked_line_once_when_its_own_file_and_a_proves_glob_both_name_it(self):
        lines = self.run_pick('e2e/header.sh', 'src/header/Title.tsx')
        self.assertIn('iphone: scripts/ios-sim run iphone -- bash e2e/run.sh header ls-round-trip', lines)

    def test_each_simulator_and_the_jest_suites_get_a_line_of_their_own(self):
        lines = self.repeat_lines('e2e/header.sh', 'e2e/edge-drawer.sh', 'e2e/composer.test.ts')
        self.assertEqual([line.split(':')[0] for line in lines], ['repeat iphone', 'repeat ipad', 'repeat jest'])
        self.assertTrue(lines[2].endswith('bash e2e/run.sh --repeat 5 jest:composer'))
        self.assertNotIn('scripts/ios-sim', lines[2])

    def test_a_shared_helper_under_e2e_changes_no_suite(self):
        self.assertEqual(self.repeat_lines('e2e/lib/helper.sh'), [])


if __name__ == '__main__':
    unittest.main()


class ChangedFilesTest(unittest.TestCase):
    def test_a_local_master_behind_origin_adds_no_files_of_its_own(self):
        repo = pathlib.Path(tempfile.mkdtemp())
        git = lambda *args: subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false',
                                            *args], cwd=repo, check=True, capture_output=True)
        git('init', '-q', '-b', 'master')
        (repo/'old').write_text('old')
        git('add', '-A'); git('commit', '-qm', 'old')
        git('checkout', '-qb', 'branch')
        (repo/'on-origin').write_text('merged since the local master')
        git('add', '-A'); git('commit', '-qm', 'merged')
        git('update-ref', 'refs/remotes/origin/master', 'HEAD')
        (repo/'mine').write_text('the branch')
        git('add', '-A'); git('commit', '-qm', 'mine')
        saved = pick.REPO
        pick.REPO = repo
        self.addCleanup(setattr, pick, 'REPO', saved)
        self.assertEqual(pick.changed_files(), ['mine'])
