"""Tests of the parts of a repository (scripts/ship_parts.py), through the commands of good_to_ship.py and
release_risks.py, in throwaway git repositories with a stand-in for gh: python3 -I -m unittest discover -s scripts
-p 'test_*.py'"""

import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parent
LIST = """
[ios]
folders =
    apps/ios
    core
# The prompts decide what the app does.
links =
    server/prompts
full-run = make full-run PART=ios
tags = ios/

[server]
folders =
    server
    core
full-run = make full-run PART=server
"""
# GitHub with two commits on a page. The statuses are in $GH_STATE, and each new one is a second newer.
GH = """#!%s -I
import datetime, json, os, pathlib, subprocess, sys
state = pathlib.Path(os.environ['GH_STATE'])
statuses = json.loads(state.read_text()) if state.exists() else []
args = sys.argv[1:]
fields = dict(args[place + 1].split('=', 1) for place, each in enumerate(args) if each in ('-f', '-F'))
if args[0] == 'issue':
    print('https://github.com/o/r/issues/' + args[2] if args[1] == 'view' else '[]')
elif 'graphql' not in args:
    now = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=len(statuses))
    statuses.append({'sha': args[2].rsplit('/', 1)[1], 'context': fields['context'], 'state': fields['state'].upper(),
                     'description': fields['description'], 'createdAt': now.strftime('%%Y-%%m-%%dT%%H:%%M:%%SZ')})
    state.write_text(json.dumps(statuses))
elif 'history(' not in fields['query']:
    nodes = [{'__typename': 'StatusContext', **each} for each in {(each['sha'], each['context']): each for each in statuses}.values()
             if each['sha'] == fields['oid']]
    print(json.dumps({'data': {'repository': {'object': {'tree': {'oid': 't'}, 'associatedPullRequests': {'nodes': []},
                                                         'statusCheckRollup': {'contexts': {'nodes': nodes}}}}}}))
else:
    log = subprocess.run(['git', '-C', os.environ['GH_REPO_DIR'], 'log', '--format=%%H%%x09%%cI%%x09%%s', fields.get('oid', 'main')],
                         check=True, capture_output=True, text=True).stdout.splitlines()
    first = int(fields.get('after', 0))
    nodes = []
    for line in log[first:first + 2]:
        sha, date, title = line.split('\\t')
        found = [each for each in statuses if (each['sha'], each['context']) == (sha, fields['context'])]
        nodes.append({'oid': sha, 'committedDate': date, 'message': title, 'associatedPullRequests': {'nodes': []},
                      'status': {'context': found[-1]} if found else None})
    target = {'history': {'nodes': nodes, 'pageInfo': {'hasNextPage': len(log) > first + 2, 'endCursor': str(first + 2)}}}
    print(json.dumps({'data': {'repository': {'object': target, 'defaultBranchRef': {'target': target}}}}))
""" % sys.executable


class ShipPartsTest(unittest.TestCase):
    parts = LIST

    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root)
        self.origin, self.repo, self.state = self.root/'origin.git', self.root/'repo', self.root/'statuses.json'
        bin_folder = self.root/'bin'
        bin_folder.mkdir()
        (bin_folder/'gh').write_text(GH)
        (bin_folder/'gh').chmod(0o755)
        self.env = {**{name: value for name, value in os.environ.items() if not name.startswith('GIT_')},
                    'PATH': '%s:%s' % (bin_folder, os.environ['PATH']), 'HOME': str(self.root), 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': os.devnull,
                    'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@t',
                    'GH_STATE': str(self.state), 'GH_REPO_DIR': str(self.origin)}
        self.seconds = 0
        subprocess.run(['git', 'init', '-q', '--bare', '-b', 'main', str(self.origin)], check=True, env=self.env)
        subprocess.run(['git', 'init', '-q', '-b', 'main', str(self.repo)], check=True, env=self.env)
        self.git('remote', 'add', 'origin', str(self.origin))
        (self.repo/'scripts').mkdir()
        for name in 'good_to_ship.py', 'release_risks.py', 'ship_parts.py':
            # Nobody else claims here, so a claim need not wait for another one.
            text = (SCRIPTS/name).read_text().replace('SETTLE_SECONDS = 4', 'SETTLE_SECONDS = 0')
            (self.repo/'scripts'/name).write_text(text)
        if self.parts:
            (self.repo/'scripts/ship-parts.ini').write_text(self.parts)
        for name in 'apps/ios/a', 'apps/web/a', 'core/a', 'server/prompts/a', 'server/a':
            (self.repo/name).parent.mkdir(parents=True, exist_ok=True)
            (self.repo/name).write_text('')
        self.first = self.commit('apps/ios/a', 'server/a', 'core/a', title='first')

    def git(self, *args):
        # Each commit gets a time of its own, because GitHub and git sort by it.
        self.seconds += 1
        date = '%d +0000' % (1798761600 + self.seconds)
        return subprocess.run(['git', '-C', str(self.repo), *args], check=True, capture_output=True, text=True,
                              env={**self.env, 'GIT_AUTHOR_DATE': date, 'GIT_COMMITTER_DATE': date}).stdout.strip()

    def push(self):
        self.git('push', '-q', 'origin', 'main')
        return self.git('rev-parse', 'HEAD')

    def commit(self, *files, title=None):
        for name in files:
            with open(self.repo/name, 'a') as file:
                file.write('more\n')
        self.git('add', '-A')
        self.git('commit', '-qm', title or 'change ' + ' '.join(files))
        return self.push()

    def run_script(self, name, *args, **env):
        return subprocess.run([sys.executable, '-I', 'scripts/' + name, *args], cwd=self.repo, env={**self.env, **env},
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60)

    def says(self, *args, code=0):
        """What good_to_ship.py says."""
        done = self.run_script('good_to_ship.py', *args)
        self.assertEqual(done.returncode, code, done.stdout + done.stderr)
        return (done.stdout + done.stderr).strip()

    def passes(self, *part):
        commit = self.git('rev-parse', 'HEAD')
        self.says('claim', *part)
        self.says('good', commit, *part)

    def report(self, *args):
        done = self.run_script('release_risks.py', *args)
        self.assertEqual(done.returncode, 0, done.stderr)
        sections, name = {}, None
        for line in done.stdout.splitlines()[2:]:
            name = line[2:14].strip() or name
            sections.setdefault(name, []).append(line[14:])
        return sections

    def contexts(self):
        return [(each['context'], each['state']) for each in json.loads(self.state.read_text())]


class WithParts(ShipPartsTest):
    def test_a_mark_stays_valid_until_a_commit_changes_a_folder_or_a_link_of_the_part(self):
        for name, mine in (('apps/web/a', True), ('server/a', True), ('core/a', False), ('server/prompts/a', False), ('apps/ios/a', False)):
            with self.subTest(name):
                self.passes('--part', 'ios')
                good = self.git('rev-parse', 'HEAD')
                newest = self.commit(name)
                said = self.says('last-good', '--part', 'ios')
                if mine:
                    self.assertIn(newest + ' is good for ios: ', said)
                    self.assertIn('0 changes of ios behind the newest. The full run passed. The mark is on %s' % good[:9], said)
                else:
                    self.assertIn(good + ' is good for ios: ', said)
                    self.assertIn('1 changes of ios behind the newest. The full run passed', said)

    def test_each_part_has_a_status_and_a_claim_of_its_own(self):
        self.says('claim', '--part', 'ios')
        self.says('claim', '--part', 'server')
        self.says('red', self.first, '7', '--part', 'server')
        self.says('good', self.first, '--part', 'ios')
        self.assertEqual(self.contexts(), [('good-to-ship/ios', 'PENDING'), ('good-to-ship/server', 'PENDING'),
                                           ('good-to-ship/server', 'FAILURE'), ('good-to-ship/ios', 'SUCCESS')])
        self.assertIn('no good commit for server', self.says('last-good', '--part', 'server', code=1))
        self.assertIn('is good for ios', self.says('last-good', '--part', 'ios'))

    def test_a_command_with_no_part_or_a_wrong_one_names_the_parts(self):
        for args in (['claim'], ['good', 'HEAD'], ['mark', 'HEAD', 'why'], ['last-good'], ['last-good', '--part', 'web'], ['last-good', '--part']):
            with self.subTest(args):
                self.assertIn('Use one of: --part ios, --part server', self.says(*args, code=2))
        for args in [], ['--ask'], ['HEAD']:
            with self.subTest(args):
                done = self.run_script('release_risks.py', *args)
                self.assertEqual(done.returncode, 2)
                self.assertIn('Use one of: --part ios, --part server', done.stderr)
        self.assertFalse(self.state.exists())

    def test_a_full_run_writes_over_no_mark_by_hand_on_an_older_commit_with_the_same_files(self):
        self.says('mark', self.first, 'urgent', '--part', 'ios')
        newest = self.commit('apps/web/a')
        self.assertIn('a person marked ' + self.first[:9], self.says('claim', '--part', 'ios', code=2))
        self.assertIn('%s and %s is free again for ios' % (newest[:9], self.first[:9]), self.says('unmark', newest, 'not urgent', '--part', 'ios'))
        self.says('last-good', '--part', 'ios', code=1)
        self.says('claim', '--part', 'ios')
        self.says('mark', self.first, 'urgent again', '--part', 'ios')
        self.assertIn('by hand during the run', self.says('red', newest, '7', '--part', 'ios', code=2))
        self.says('release', newest, '--part', 'ios')
        self.assertIn('urgent again', self.says('last-good', '--part', 'ios'))

    def test_the_newest_result_for_the_same_files_decides_and_a_run_that_goes_on_is_none(self):
        self.passes('--part', 'ios')
        newest = self.commit('apps/web/a')
        self.says('claim', '--part', 'ios')
        self.assertIn('is good for ios', self.says('last-good', '--part', 'ios'))
        self.says('red', newest, '7', '--part', 'ios')
        self.says('last-good', '--part', 'ios', code=1)

    def test_a_merge_counts_for_the_commits_that_it_brings(self):
        self.git('checkout', '-qb', 'side')
        self.commit('apps/ios/a', title='ios on a side branch')
        self.git('checkout', '-q', 'main')
        good = self.commit('apps/web/a')
        self.passes('--part', 'ios')
        self.git('merge', '-q', '--no-ff', '-m', 'Merge the side branch', 'side')
        self.push()
        self.assertIn(good + ' is good for ios', self.says('last-good', '--part', 'ios'))
        self.assertEqual(self.report('--part', 'ios')['NOT TESTED'], ['1 changes of ios since the last full run that passed', 'Merge the side branch'])

    def test_a_change_before_a_folder_moved_still_ends_the_mark(self):
        for old, new in (('apps/ios', 'apps/phone'), ('apps/phone', 'core/phone')):
            with self.subTest(new):
                good = self.git('rev-parse', 'HEAD')
                self.passes('--part', 'ios')
                self.commit(old + '/a', title='not tested')
                self.git('mv', old, new)
                file = self.repo/'scripts/ship-parts.ini'
                file.write_text(file.read_text().replace('    %s\n' % old, '    %s\n' % new if new == 'apps/phone' else ''))
                self.commit(title='move')
                self.assertIn(good + ' is good for ios: ', self.says('last-good', '--part', 'ios'))
                self.assertEqual(self.report('--part', 'ios')['NOT TESTED'], ['2 changes of ios since the last full run that passed', 'move', 'not tested'])

    def test_a_commit_that_deletes_a_folder_and_takes_it_out_of_the_list_ends_the_mark(self):
        file = self.repo/'scripts/ship-parts.ini'
        self.passes('--part', 'ios')
        file.write_text(LIST.replace('apps/ios\n', 'apps/ios\n\n'))
        self.commit(title='only the text of the list')
        self.assertIn('0 changes of ios behind', self.says('last-good', '--part', 'ios'))
        self.git('rm', '-rq', 'server/prompts')
        file.write_text(LIST.replace('links =\n    server/prompts\n', ''))
        self.commit(title='delete the prompts')
        self.assertIn('1 changes of ios behind', self.says('last-good', '--part', 'ios'))
        self.assertEqual(self.run_script('release_risks.py', '--part', 'ios', '--ask').returncode, 5)

    def test_a_list_that_was_wrong_once_stops_nothing_later(self):
        file = self.repo/'scripts/ship-parts.ini'
        for wrong in '[ios', LIST.replace('apps/ios', '../ios'):
            file.write_text(wrong)
            self.commit(title='wrong')
        file.write_text(LIST)
        self.commit(title='right')
        self.passes('--part', 'ios')
        self.assertIn('is good for ios', self.says('last-good', '--part', 'ios'))

    def test_a_checkout_that_is_behind_reads_the_newest_commits_from_origin(self):
        self.passes('--part', 'ios')
        newest = self.commit('apps/web/a')
        other = self.root/'other'
        subprocess.run(['git', 'clone', '-q', str(self.origin), str(other)], check=True, env=self.env)
        self.repo, behind = other, self.repo
        newest = self.commit('apps/web/a')
        self.repo = behind
        self.assertIn(newest + ' is good for ios', self.says('last-good', '--part', 'ios'))

    def test_the_report_counts_only_the_commits_that_change_the_part(self):
        self.passes('--part', 'ios')
        for name in 'apps/web/a', 'server/prompts/a', 'server/a', 'apps/ios/a', 'apps/web/a':
            self.commit(name)
        said = self.report('--part', 'ios')
        self.assertEqual(said['FULL RUN'], ['none on this commit', 'the last one that passed is %s, 2 changes of ios back' % self.first[:9]])
        self.assertEqual(said['NOT TESTED'], ['2 changes of ios since the last full run that passed', 'change apps/ios/a', 'change server/prompts/a'])
        self.assertEqual(said["CAN'T UNDO"], ['none named', 'not known for 2 landings: nobody assessed them'])

    def test_a_release_needs_no_answer_when_the_mark_on_an_older_commit_still_counts(self):
        self.passes('--part', 'ios')
        newest = self.commit('apps/web/a')
        done = self.run_script('release_risks.py', '--part', 'ios', '--ask')
        self.assertEqual((done.returncode, done.stdout), (0, '%s is good to ship for ios. The full run passed on %s.\n' % (newest[:9], self.first[:9])))
        self.assertEqual(self.report('--part', 'ios')['FULL RUN'], ['passed on %s, and nothing of ios changed since' % self.first[:9]])
        self.assertEqual(self.run_script('release_risks.py', '--ask', '--part', 'server').returncode, 5)
        self.commit('core/a')
        self.assertEqual(self.run_script('release_risks.py', '--part', 'ios', '--ask').returncode, 5)
        self.assertEqual(self.run_script('release_risks.py', '--part', 'ios', '--ask', RISKS='seen').returncode, 0)

    def test_with_no_full_run_only_a_version_tag_of_the_part_is_a_base(self):
        self.git('tag', 'ios/1.0.0')
        self.commit('apps/ios/a')
        self.git('tag', 'server/2.0.0')
        self.commit('apps/web/a')
        self.assertEqual(self.report('--part', 'ios')['NOT TESTED'], ['1 changes of ios since ios/1.0.0. No full run passed', 'change apps/ios/a'])
        self.assertTrue(self.report('--part', 'server')['NOT TESTED'][0].startswith('not known since when'))

    def test_the_status_of_a_part_is_no_check_of_the_ci(self):
        self.says('claim', '--part', 'server')
        self.assertTrue(self.report('--part', 'ios')['CI'][0].startswith('not known: no check ran'))

    def test_the_claim_lives_with_the_command_and_gives_its_result(self):
        self.assertIn('claim on %s for ios' % self.first[:9], self.says('claim', '--part', 'ios', '--', 'sh', '-c', 'exit 7', '--part', code=7))

    def test_the_parts_are_shown_with_what_is_in_none_of_them(self):
        self.assertEqual(self.says('parts').splitlines(), [
            'ios: make full-run PART=ios', '    folders: apps/ios, core', '    links: server/prompts',
            'server: make full-run PART=server', '    folders: server, core', 'in no part: apps/web, scripts'])

    def test_a_mistake_in_the_list_stops_and_says_what_is_wrong(self):
        for old, new, words in (('    apps/ios', '    apps/iso', '[ios]: git has no file in apps/iso'),
                                ('links =', 'link =', '[ios]: there is no key link'),
                                ('full-run = make full-run PART=server', '', '[server]: full-run is missing'),
                                ('[server]', '[ios]', 'already exists'),
                                ('[ios]', '[my app]', 'other characters'),
                                (LIST, '', 'names no part')):
            with self.subTest(words):
                (self.repo/'scripts/ship-parts.ini').write_text(LIST.replace(old, new))
                self.assertIn(words, self.says('last-good', '--part', 'ios', code=2))


class WithNoParts(ShipPartsTest):
    parts = None

    def test_each_commit_needs_a_full_run_of_its_own(self):
        self.passes()
        self.assertEqual(self.contexts(), [('good-to-ship', 'PENDING'), ('good-to-ship', 'SUCCESS')])
        self.assertRegex(self.says('last-good'), r'^%s is good: -?\d+ h old, 0 commits behind the newest. The full run passed$' % self.first)
        self.commit('apps/web/a')
        self.assertRegex(self.says('last-good'), r'^%s is good: -?\d+ h old, 1 commits behind the newest. The full run passed$' % self.first)
        said = self.report()
        self.assertEqual(said['FULL RUN'], ['none on this commit', 'the last one that passed is %s, 1 commits back' % self.first[:9]])
        self.assertEqual(said['NOT TESTED'], ['1 landings since the last full run that passed', 'change apps/web/a'])
        self.assertEqual(self.run_script('release_risks.py', '--ask').returncode, 5)
        done = self.run_script('release_risks.py', '--ask', self.first)
        self.assertEqual((done.returncode, done.stdout), (0, self.first[:9] + ' is good to ship. The full run passed.\n'))

    def test_every_version_tag_is_a_base(self):
        self.git('tag', 'v1.0.0')
        self.commit('apps/web/a')
        self.assertEqual(self.report()['NOT TESTED'], ['1 landings since v1.0.0. No full run passed', 'change apps/web/a'])

    def test_a_part_that_a_command_names_is_refused(self):
        self.assertIn('this repository has no parts', self.says('last-good', '--part', 'ios', code=2))
        self.assertIn('this repository has no parts', self.says('parts'))


del ShipPartsTest

if __name__ == '__main__':
    unittest.main()
