"""Tests of scripts/good_to_ship.py, with a GitHub in memory: python3 -I -m unittest discover -s scripts
-p 'test_*.py'"""

import datetime
import sys
import unittest

import good_to_ship

START = datetime.datetime(2026, 12, 31, 12, tzinfo=datetime.timezone.utc)


class FakeGitHub:
    """Three commits, c3 is the newest. Each status gets the time of the clock."""

    def __init__(self):
        self.time = START
        self.statuses = {}
        self.links = {}
        self.before_post = None

    def now(self):
        return self.time

    def history(self):
        for age, sha in enumerate(['c3' * 20, 'c2' * 20, 'c1' * 20]):
            yield {'sha': sha, 'date': START - datetime.timedelta(hours=10 * age), 'status': self.statuses.get(sha)}

    def post(self, sha, state, description, link=None):
        first, self.before_post = self.before_post, None
        if first:
            first()
        self.time += datetime.timedelta(seconds=1)
        self.statuses[sha] = {'state': state.upper(), 'description': description,
                              'createdAt': self.time.strftime('%Y-%m-%dT%H:%M:%SZ')}
        self.links[sha] = link


class Worktree:
    def __init__(self, name, head='c3'):
        self.name, self.sha = name, head * 20

    def head(self):
        return self.sha

    def full(self, commit):
        return commit * 20

    def run_name(self):
        return self.name


class GoodToShipTest(unittest.TestCase):
    def setUp(self):
        self.github = FakeGitHub()
        self.ann, self.bob = Worktree('aaaa'), Worktree('bbbb')

    def claim(self, worktree):
        return good_to_ship.claim(self.github, worktree, self.github.now, sleep=lambda _: None)

    def finish(self, worktree, state='success', commit='c3'):
        return good_to_ship.finish(self.github, worktree, commit, state, 'done')

    def assertRefused(self, code, call, *args, **named):
        with self.assertRaises(good_to_ship.Refused) as caught:
            call(*args, **named)
        self.assertEqual(caught.exception.code, code)

    def test_only_one_run_has_the_claim(self):
        self.claim(self.ann)
        self.assertRefused(3, self.claim, self.bob)

    def test_a_claim_on_an_older_commit_counts_too(self):
        self.claim(Worktree('aaaa', 'c2'))
        self.assertRefused(3, self.claim, self.bob)

    def test_the_owner_renews_the_claim(self):
        self.claim(self.ann)
        self.github.time += datetime.timedelta(minutes=50)
        self.claim(self.ann)
        self.github.time += datetime.timedelta(minutes=50)
        self.assertRefused(3, self.claim, self.bob)

    def test_the_claim_of_a_dead_run_ends(self):
        self.claim(self.ann)
        self.github.time += datetime.timedelta(minutes=61)
        self.claim(self.bob)
        self.assertRefused(2, self.finish, self.ann)

    def test_two_claims_at_the_same_moment_leave_one(self):
        for head in 'c3', 'c2':
            with self.subTest(head=head):
                self.setUp()
                # Bob looked before Ann posted, and posts after Ann.
                bob = Worktree('bbbb', head)
                self.github.before_post = lambda: self.github.post(
                    self.ann.sha, 'pending', 'A full run is in progress on mac (run aaaa)')
                self.claim(bob)
                self.assertRefused(3, self.claim, self.ann)
                self.finish(bob, commit=head)

    def test_the_one_that_loses_on_another_commit_leaves_no_claim(self):
        def later():
            self.github.time += datetime.timedelta(seconds=2)
            self.github.post('c2' * 20, 'pending', 'A full run is in progress on mac (run aaaa)')
            self.github.time -= datetime.timedelta(seconds=2)
        self.github.before_post = later
        self.assertRefused(3, self.claim, self.bob)
        self.assertEqual(self.github.statuses['c3' * 20]['state'], 'ERROR')

    def test_the_claim_lives_as_long_as_the_command(self):
        def renew():
            self.github.time += datetime.timedelta(minutes=50)
            self.claim(self.ann)
        self.claim(self.ann)
        command = [sys.executable, '-c', 'import time; time.sleep(1); raise SystemExit(7)']
        self.assertEqual(good_to_ship.run_with_claim(command, renew, every=0.2), 7)
        self.assertGreater(self.github.time - START, datetime.timedelta(hours=1))
        self.assertRefused(3, self.claim, self.bob)

    def test_a_renewal_that_fails_does_not_stop_the_command(self):
        def renew():
            raise good_to_ship.Refused('GitHub is away')
        command = [sys.executable, '-c', 'import time; time.sleep(0.5)']
        self.assertEqual(good_to_ship.run_with_claim(command, renew, every=0.2), 0)

    def test_a_result_needs_the_claim(self):
        self.assertRefused(2, self.finish, self.ann)
        self.claim(self.ann)
        self.assertRefused(2, self.finish, self.bob)
        self.finish(self.ann)
        self.assertRefused(2, self.finish, self.ann)

    def test_a_result_ends_the_claim(self):
        self.claim(self.ann)
        self.finish(self.ann, 'failure')
        self.claim(self.bob)

    def test_a_run_that_did_not_end_leaves_no_claim_and_no_good_commit(self):
        self.claim(self.ann)
        self.finish(self.ann, 'error')
        self.assertRefused(1, good_to_ship.last_good, self.github, self.github.now)
        self.claim(self.bob)

    def test_a_commit_of_another_branch_cannot_be_claimed(self):
        self.assertRefused(2, self.claim, Worktree('aaaa', 'ff'))

    def test_a_red_commit_after_a_good_one_keeps_the_good_one(self):
        self.assertRefused(1, good_to_ship.last_good, self.github, self.github.now)
        self.claim(Worktree('aaaa', 'c2'))
        self.finish(Worktree('aaaa'), commit='c2')
        self.claim(self.ann)
        self.finish(self.ann, 'failure')
        self.assertEqual(good_to_ship.last_good(self.github, lambda: START),
                         '%s is good: 10 h old, 1 commits behind the newest. done' % ('c2' * 20))


    def decide(self, state, reason='the fix is urgent', commit='c3'):
        return good_to_ship.decide(self.github, self.ann, commit, state, reason)

    def test_a_person_can_mark_a_red_commit_and_the_status_says_so(self):
        self.claim(self.ann)
        self.finish(self.ann, 'failure')
        self.decide('success')
        self.assertIn('Set by hand: the fix is urgent', good_to_ship.last_good(self.github, lambda: START))

    def test_a_full_run_does_not_write_over_a_mark_set_by_hand(self):
        self.claim(self.ann)
        self.decide('success')
        self.assertRefused(2, self.claim, self.ann)
        self.assertRefused(2, self.finish, self.ann, 'failure')
        self.assertEqual(self.github.statuses['c3' * 20]['state'], 'SUCCESS')

    def test_a_person_can_take_a_mark_away_and_a_full_run_can_start_again(self):
        self.claim(self.ann)
        self.finish(self.ann)
        self.decide('error')
        self.assertRefused(1, good_to_ship.last_good, self.github, self.github.now)
        self.claim(self.bob)

    def test_a_mark_needs_a_reason(self):
        self.assertRefused(2, self.decide, 'success', ' ')
        self.assertEqual(self.github.statuses, {})


if __name__ == '__main__':
    unittest.main()
