#!/usr/bin/env python3
# ship_parts.py 1 - the original is muxify-dev/muxify-mobile scripts/ship_parts.py; fix it there, then copy it.
"""What scripts/good_to_ship.py and scripts/release_risks.py share: the commit status that says that a commit can ship."""

GOOD = 'good-to-ship'
BY_HAND = 'Set by hand: '


def marked(status):
    return bool(status) and status['state'] == 'SUCCESS'


def by_hand(status):
    """A person set the mark. Such a commit can ship too, but the mark tested nothing."""
    return marked(status) and (status['description'] or '').startswith(BY_HAND)
