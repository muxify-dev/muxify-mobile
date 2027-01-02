"""Tests of scripts/release_risks.py, with a GitHub in memory: python3 -I -m unittest discover -s scripts -p 'test_*.py'"""

import json
import os
import pathlib
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import release_risks


def landing(name, full_run=None, body='🚪 $\\color{green}\\textsf{two-way}$ · 💥 none', said=''):
    return {'sha': name * 9, 'title': 'Landing ' + name, 'pull': {'number': ord(name), 'body': body} if body is not None else None,
            'status': full_run and {'state': full_run, 'description': said}}


class Away:
    """A GitHub that does not answer."""

    def history(self, sha):
        raise release_risks.Unknown('no network')

    checks = history

    def issues(self):
        raise release_risks.Unknown('no network')


class Memory:
    def __init__(self, history, checks=(('app', 'passed'),), issues=()):
        self.found, self.results, self.open = history, checks, list(issues)

    def history(self, sha):
        return self.found

    def checks(self, sha):
        return iter(self.results)

    def issues(self):
        return self.open


class Tags:
    def __init__(self, tag=None):
        self.tag = tag

    def last_tag(self, sha):
        if not self.tag:
            raise release_risks.Unknown('no tag')
        return self.tag


class ReleaseRisksTest(unittest.TestCase):
    def report(self, github, tag=None):
        return dict(release_risks.report(github, Tags(tag), 'abc'))

    def test_a_commit_that_passed_the_full_run_has_nothing_untested(self):
        said = self.report(Memory([landing('a', 'SUCCESS')]))
        self.assertEqual(said['FULL RUN'], ['passed on this commit'])
        self.assertEqual(said['NOT TESTED'], ['0 landings since the last full run that passed'])
        self.assertEqual(said['CI'], ['passed: app'])

    def test_it_lists_what_landed_after_the_last_good_commit(self):
        said = self.report(Memory([landing('a'), landing('b', 'FAILURE', said='Red: see issue #7'), landing('c', 'SUCCESS')]))
        self.assertEqual(said['FULL RUN'], ['none on this commit', 'the last one that passed is ccccccccc, 2 commits back',
                                            'a later one FAILED on bbbbbbbbb: Red: see issue #7'])
        self.assertEqual(said['NOT TESTED'], ['2 landings since the last full run that passed', 'Landing a', 'Landing b'])

    def test_a_red_or_a_running_full_run_on_the_commit_itself_is_named(self):
        for state, line in ('FAILURE', 'FAILED on this commit: words'), ('PENDING', 'runs now on this commit: words'):
            with self.subTest(state):
                self.assertEqual(self.report(Memory([landing('a', state, said='words')]))['FULL RUN'][0], line)

    def test_a_mark_set_by_hand_is_named_and_counts_as_no_full_run(self):
        said = self.report(Memory([landing('a', 'SUCCESS', said='Set by hand: urgent'), landing('b', 'SUCCESS')]))
        self.assertEqual(said['FULL RUN'][0], 'none on this commit: set by hand: urgent')
        self.assertEqual(said['NOT TESTED'], ['1 landings since the last full run that passed', 'Landing a'])

    def test_only_a_commit_with_no_mark_needs_an_answer(self):
        for mark, words, code in (('SUCCESS', 'The full run passed', 0), ('SUCCESS', 'Set by hand: urgent', 0), ('FAILURE', 'Red', 5), (None, '', 5)):
            with self.subTest(words), mock.patch.object(release_risks, 'GitHub', lambda part: Memory([landing('a', mark, said=words)])), \
                    mock.patch.object(release_risks, 'Checkout') as checkout, mock.patch.object(release_risks, 'agreed', return_value=False), \
                    mock.patch('builtins.print'):
                checkout.return_value.full.return_value = 'a' * 40
                checkout.return_value.last_tag.side_effect = release_risks.Unknown('no tag')
                self.assertEqual(release_risks.main(['--ask']), code)

    def test_with_no_full_run_it_counts_from_the_version_tag(self):
        said = self.report(Memory([landing('a'), landing('b')]), tag=('v1.2.0', 'b' * 9))
        self.assertEqual(said['NOT TESTED'], ['1 landings since v1.2.0. No full run passed', 'Landing a'])

    def test_with_no_base_it_says_so_and_shows_the_newest(self):
        said = self.report(Memory([landing('a')] * 60))['NOT TESTED']
        self.assertTrue(said[0].startswith('not known since when'), said[0])
        self.assertEqual(said[-1], 'and 42 more')

    def test_it_names_a_one_way_door_and_a_landing_that_nobody_assessed(self):
        one_way = landing('b', body='🧱 x · 🚪 $\\color{red}\\textsf{one-way}$ · 💥 none')
        said = self.report(Memory([landing('a', body=None), one_way, landing('c', 'SUCCESS')]))
        self.assertEqual(said["CAN'T UNDO"], ['Landing b', 'not known for 1 landings: nobody assessed them'])

    def test_it_names_a_check_that_a_landing_left_red_and_no_example_of_one(self):
        body = '```\nLeft red: `example` at 1\n```\n- **Left red:** `ui` at abc: https://x/1\r\n'
        said = self.report(Memory([landing('a', body=body), landing('b', 'SUCCESS')]))['LEFT RED']
        self.assertEqual(said, ['#97 Left red: `ui` at abc: https://x/1'])

    def test_a_pull_request_with_many_commits_hides_no_other_check_that_was_left_red(self):
        many = [landing('a', body='Left red: `ui` at abc: https://x/1')] * 9
        said = self.report(Memory([*many, landing('b', body='Left red: `ios` at def: https://x/2')]))['LEFT RED']
        self.assertEqual(said, ['#97 Left red: `ui` at abc: https://x/1', '#98 Left red: `ios` at def: https://x/2'])

    def test_a_failed_and_a_running_check_of_the_ci_are_named(self):
        said = self.report(Memory([landing('a')], checks=[('app', 'passed'), ('ios', 'failed'), ('web', 'running')]))
        self.assertEqual(said['CI'], ['FAILED: ios', 'still running: web'])

    def test_a_cancelled_check_is_no_failure_and_counts_only_when_it_ended_in_no_other_run(self):
        said = self.report(Memory([landing('a')], checks=[('app', 'cancelled'), ('app', 'passed'), ('ios', 'cancelled'), ('web', 'passed')]))
        self.assertEqual(said['CI'], ['not known, cancelled: ios'])

    def test_a_commit_with_no_check_is_not_known_and_not_passed(self):
        self.assertEqual(self.report(Memory([landing('a')], checks=[]))['CI'], ['not known: no check ran on this commit, or on a pull request with the same files'])

    def test_the_checks_of_the_pull_request_count_only_for_the_same_files(self):
        def commit(tree, **states):
            nodes = [{'__typename': 'StatusContext', 'context': name, 'state': state} for name, state in states.items()]
            return {'tree': {'oid': tree}, 'statusCheckRollup': {'contexts': {'nodes': nodes}} if nodes else None}

        def job(workflow, name, conclusion):
            return {'__typename': 'CheckRun', 'name': name, 'status': 'COMPLETED', 'conclusion': conclusion,
                    'checkSuite': {'workflowRun': workflow and {'workflow': {'name': workflow}}}}

        def checks(merged, head):
            pulls = {'nodes': [{'commits': {'nodes': [{'commit': head}]}}]}
            answer = {'data': {'repository': {'object': {**merged, 'associatedPullRequests': pulls}}}}
            with mock.patch.object(release_risks, 'run', return_value=json.dumps(answer)):
                return list(release_risks.GitHub().checks('abc'))

        self.assertEqual(checks(commit('t1'), commit('t1', ios='SUCCESS')), [('ios', 'passed')])
        self.assertEqual(checks(commit('t2'), commit('t1', ios='SUCCESS')), [])
        self.assertEqual(checks(commit('t1', app='FAILURE'), commit('t1', app='SUCCESS', ios='SUCCESS')), [('app', 'failed'), ('ios', 'passed')])
        twice = commit('t1')
        twice['statusCheckRollup'] = {'contexts': {'nodes': [job('CI', 'test', 'CANCELLED'), job('Nightly', 'test', 'SUCCESS'), job(None, 'lint', 'SUCCESS')]}}
        self.assertEqual(checks(twice, commit('t2')), [('CI / test', 'cancelled'), ('Nightly / test', 'passed'), ('lint', 'passed')])
        self.assertEqual(release_risks.checks(checks(twice, twice)), ['not known, cancelled: CI / test'])
        cancelled = checks(commit('t1', app='CANCELLED'), commit('t1', app='SUCCESS'))
        self.assertEqual(release_risks.checks(cancelled), ['passed: app'])

    def test_a_red_full_run_with_no_good_one_before_it_is_the_last_one(self):
        said = self.report(Memory([landing('a'), landing('b', 'FAILURE', said='Red')]))
        self.assertEqual(said['FULL RUN'][-1], 'the last one before it FAILED on bbbbbbbbb: Red')

    def test_flaky_issues_are_counted_apart_from_the_bugs(self):
        issues = [{'number': 1, 'title': 'It crashes', 'labels': []}, {'number': 2, 'title': 'Flaky: x', 'labels': [{'name': 'flaky'}]}]
        said = self.report(Memory([landing('a')], issues=issues))
        self.assertEqual((said['BUGS'], said['FLAKY']), (['#1 It crashes'], ['1 tests have an open issue']))

    def test_when_github_does_not_answer_every_line_is_not_known(self):
        said = self.report(Away())
        self.assertEqual(set(said), {'FULL RUN', 'NOT TESTED', 'LEFT RED', "CAN'T UNDO", 'CI', 'BUGS', 'FLAKY'})
        self.assertEqual({line for lines in said.values() for line in lines}, {'not known: no network'})

    def answer(self, typed, terminal=True, **env):
        with mock.patch.dict(os.environ, env), mock.patch.object(release_risks.sys, 'stdin') as stdin, \
                mock.patch('builtins.input', return_value=typed), mock.patch.object(release_risks.sys, 'stderr'):
            stdin.isatty.return_value = terminal
            return release_risks.agreed()

    def test_when_github_gives_an_answer_of_another_shape_every_line_is_not_known_and_a_yes_still_counts(self):
        for answer in '', '<html>', 'null', '{"data": null}', '{"data": {"repository": {"object": {}}}}', '[1]', \
                '{"data": {"repository": "words"}}', '{"data": {"repository": {"object": {"history": {"nodes": [], "pageInfo": {"hasNextPage": false}}}}}}':
            with self.subTest(answer), mock.patch.object(release_risks, 'run', return_value=answer):
                said = self.report(release_risks.GitHub())
                for name in 'FULL RUN', 'NOT TESTED', 'LEFT RED', "CAN'T UNDO", 'CI', 'BUGS', 'FLAKY':
                    self.assertTrue(said[name][0].startswith('not known: '), said)
                with mock.patch.dict(os.environ, RISKS='seen'), mock.patch('builtins.print'):
                    self.assertEqual(release_risks.main(['--ask', 'abc']), 0)

    def test_a_landing_that_says_it_left_nothing_red_names_no_check(self):
        said = self.report(Memory([landing('a', body='Left red: none'), landing('b', body='**Left red:** None.'), landing('c', body='Left red: `none`')]))
        self.assertEqual(said['LEFT RED'], ['none named'])

    def test_only_a_clear_yes_or_a_report_that_was_seen_lets_it_out(self):
        self.assertTrue(self.answer('y'))
        self.assertFalse(self.answer(''))
        self.assertFalse(self.answer('y', terminal=False))
        self.assertTrue(self.answer('', terminal=False, RISKS='seen'))

    def landed(self, answer, args=('--landing', '12', 'HEAD')):
        """The exit status and the words for a commit 'aaa...', when gh gives this answer about the pull request."""
        said = []
        with mock.patch.object(release_risks, 'run', return_value=answer if isinstance(answer, str) else json.dumps(answer)), \
                mock.patch.object(release_risks.Checkout, 'full', return_value='a' * 40), \
                mock.patch.dict(os.environ, RISKS='seen'), mock.patch('builtins.print', side_effect=lambda *words, **_: said.extend(words)):
            return release_risks.main(list(args)), ' '.join(said)

    def test_the_merge_of_a_pull_request_that_tells_its_risks_needs_no_yes_and_shows_no_report(self):
        pull = {'state': 'MERGED', 'mergeCommit': {'oid': 'a' * 40}, 'body': 'Words.\n\n## What we release\n\n- **Changes:** more'}
        code, said = self.landed(pull)
        self.assertEqual(code, 0)
        self.assertEqual(said, 'aaaaaaaaa is the landing of #12, which tells its risks.')
        for change, reason in (({'state': 'OPEN', 'mergeCommit': None}, 'is not merged'),
                               ({'mergeCommit': {'oid': 'b' * 40}}, 'was merged as bbbbbbbbb, and this is aaaaaaaaa'),
                               ({'mergeCommit': None}, 'was merged as an unknown commit'),
                               ({'body': None}, 'has no part "What we release"'),
                               ({'body': 'We say what we release later.'}, 'has no part "What we release"'),
                               ({'body': '<!--\n## What we release\n-->'}, 'has no part "What we release"')):
            with self.subTest(reason):
                code, said = self.landed({**pull, **change})
                self.assertEqual(code, 5)
                self.assertIn(reason, said)

    def test_a_landing_that_nobody_can_look_up_stays_here(self):
        for answer in '', '<html>', 'null', '{}', '[1]':
            with self.subTest(answer):
                code, said = self.landed(answer)
                self.assertEqual(code, 5)
                self.assertIn('not known: ', said)

    def test_a_landing_needs_the_number_of_its_pull_request(self):
        for args in ('--landing',), ('--landing', 'HEAD'), ('--landing', '0'), ('--landing', '12', 'a', 'b'), ('--landing', '12', '--ask'):
            with self.subTest(args):
                self.assertEqual(self.landed({}, args)[0], 2)


if __name__ == '__main__':
    unittest.main()
