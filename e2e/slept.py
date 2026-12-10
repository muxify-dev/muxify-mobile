"""How long this Mac slept since a mark, for e2e/run.sh.

    python3 -I e2e/slept.py mark            prints the mark: the seconds this Mac slept since it started
    python3 -I e2e/slept.py since <mark>    prints the whole seconds it slept since the mark

A Mac that sleeps stops the simulator, the app, agent-device and the suite's clock, and wakes them all at once. On
2026-12-10 the lid closed during the header suite: the Mac slept 1147 s, and the suite failed 1 s after the wake,
while the app had not run again yet. That failure says nothing about the suite. e2e/run.sh gives a suite that failed
after a sleep a second try and no FLAKY verdict, and does not judge the time of a suite that a sleep made longer.

CLOCK_MONOTONIC_RAW counts the time asleep and CLOCK_UPTIME_RAW does not, so their difference is the time asleep.
MUXIFY_E2E_SLEPT_FILE, when set, holds that number in place of the clocks, so that a test can make a sleep.
"""

import os
import sys
import time


def asleep():
    """The seconds this Mac slept since it started."""
    fake = os.environ.get('MUXIFY_E2E_SLEPT_FILE')
    if fake:
        with open(fake) as file:
            return float(file.read().strip() or 0)
    return time.clock_gettime(time.CLOCK_MONOTONIC_RAW) - time.clock_gettime(time.CLOCK_UPTIME_RAW)


def main(argv):
    if argv[1:] == ['mark']:
        print('%.3f' % asleep())
    elif len(argv) == 3 and argv[1] == 'since':
        print(int(asleep() - float(argv[2])))
    else:
        sys.exit(__doc__)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
