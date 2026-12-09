"""The environment cause of a failed e2e attempt, when its log shows one.

    python3 -I e2e/failure_cause.py env <log>    prints the cause and exits 0; exits 1 when the log shows none

e2e/run.sh runs a failed suite once more in a run of every suite, because a pass on the second try is what shows a
FLAKY suite. A failure with an environment cause is not a flake of the suite: the simulator, the agent-device daemon or
the Host CLI is in a state that the reset between tries does not change, so the second try fails the same way and only
costs its time. In the runs of 2026-11-28 to 2026-12-08, no second try after one of these causes passed: 0 of 16,
which took 607 s. For such a failure, e2e/run.sh gives no second try, and the verdict is FAIL with the cause.

A known-flake record that matches the failure still gives its reruns: the record is the more exact word.
"""

import pathlib
import re
import sys

# (cause, where it shows, pattern). 'fail' is the last FAIL: line of the log, where a suite says what it found;
# 'log' is any line, for the tools' own errors.
CAUSES = (
    ('the keyboard state of the simulator', 'fail', re.compile(
        r'a physical keyboard was in use or unknown'
        r'|the keyboard is up before anything asked for it'
        r'|no Keyboard button in the Key Row'
        r'|the Keyboard button did not move the keyboard')),
    ('another agent-device session holds the simulator', 'log', re.compile(r'\bDEVICE_IN_USE\b')),
    ("the Host CLI build is older than the protocol of the app's tests", 'log', re.compile(
        r'host_cli: .* is not a build of ')),
    # A tool that could not write its file says nothing about the suite. The suite can pass on a second try only
    # when something else freed the disk in the meantime, which is no proof that it passed for a reason of its own.
    ("this Mac's disk is full", 'log', re.compile(r'\bENOSPC\b|[Nn]o space left on device')),
)

FAIL_LINE = re.compile(r'^(?:\[ *\d+s\] )?FAIL: ', re.M)


def environment_cause(log):
    """The cause of the failure in the text of an attempt's log, or None when it shows none of CAUSES."""
    fails = [line for line in log.splitlines() if FAIL_LINE.match(line)]
    last_fail = fails[-1] if fails else ''
    for cause, where, pattern in CAUSES:
        if pattern.search(last_fail if where == 'fail' else log):
            return cause
    return None


def main(argv):
    if len(argv) != 3 or argv[1] != 'env':
        sys.exit(__doc__)
    cause = environment_cause(pathlib.Path(argv[2]).read_text(errors='replace'))
    if cause is None:
        return 1
    print(cause)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
