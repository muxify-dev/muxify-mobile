"""The environment cause, or the agent-device cause, of a failed e2e attempt, when its log shows one.

    python3 -I e2e/failure_cause.py env <log>    prints the cause and exits 0; exits 1 when the log shows none
    python3 -I e2e/failure_cause.py tool <log>   the same for a failure that agent-device caused

e2e/run.sh runs a failed suite once more in a run of every suite, because a pass on the second try is what shows a
FLAKY suite. A failure with an environment cause is not a flake of the suite: the simulator, the agent-device daemon or
the Host CLI is in a state that the reset between tries does not change, so the second try fails the same way and only
costs its time. In the runs of 2026-11-28 to 2026-12-08, no second try after one of these causes passed: 0 of 16,
which took 607 s. For such a failure, e2e/run.sh gives no second try, and the verdict is FAIL with the cause.

A known-flake record that matches the failure still gives its reruns: the record is the more exact word.

A failure that agent-device caused (TOOL_CAUSES) is not an environment cause: the tool, which drives the app, failed,
and the app and the suite did not. e2e/run.sh gives it its own verdict, TOOL, in every run, so that a person can tell
"my change broke the suite" from "agent-device failed", and the count of TOOL verdicts for each suite can back a report
to the people who maintain agent-device (scripts/flaky_issues.py keeps it). A signature is in TOOL_CAUSES only when
a log of a run shows it, and only when the tool says that it failed in its own work. The Error lines that say that a
selector matched many elements, or that a wait timed out, are no signature: the suite wrote the selector or the wait.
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
    # e2e/host_cli.py prints its one problem on a host_cli: line, and e2e/sandbox.sh then stops before the suite.
    ("the Host CLI build does not fit the app's tests", 'log', re.compile(r'^(?:\[ *\d+s\] )?host_cli: ', re.M)),
    # A tool that could not write its file says nothing about the suite. The suite can pass on a second try only
    # when something else freed the disk in the meantime, which is no proof that it passed for a reason of its own.
    ("this Mac's disk is full", 'log', re.compile(r'\bENOSPC\b|[Nn]o space left on device')),
)

# (cause, pattern) of the log of a failure that agent-device caused. The runner is the app that agent-device installs
# on the simulator to press and type for it. Environment causes are checked first: a full disk (ENOSPC) also shows as an
# agent-device Error line, and it is the disk's fault.
TOOL_CAUSES = (
    ('the sandbox Link Fault was not acknowledged', re.compile(r'FAIL: no sandbox Link Fault acknowledgement: ')),
    ('the agent-device runner crashed', re.compile(
        r'AgentDeviceRunnerUITests-Runner encountered an error \(Test crashed with signal')),
    ('the agent-device runner could not clear a text field', re.compile(r'Error \(TEXT_INPUT_CLEAR_NOT_OBSERVED\)')),
    # The daemon gave no answer to a request in its time: go-to, run 20261209T162530Z, on a Mac with a load of 11.
    ('the agent-device daemon did not answer in time', re.compile(r'Error \(COMMAND_FAILED\): Daemon request timed out')),
    # e2e/command-keys.sh writes it when a step fails and the key log shows that the app got none of the keys XCUITest
    # pressed for it: the simulator dropped the press before UIApplication.sendEvent (#188).
    ('the simulator lost a hardware key that XCUITest pressed', re.compile(
        r'the app got none of the hardware keys that XCUITest pressed')),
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


def tool_cause(log):
    """The agent-device cause of the failure in the text of an attempt's log, or None when it shows none of
    TOOL_CAUSES. An environment cause wins: a run reports that one when both show."""
    if environment_cause(log) is not None:
        return None
    for cause, pattern in TOOL_CAUSES:
        if pattern.search(log):
            return cause
    return None


def main(argv):
    finders = {'env': environment_cause, 'tool': tool_cause}
    if len(argv) != 3 or argv[1] not in finders:
        sys.exit(__doc__)
    cause = finders[argv[1]](pathlib.Path(argv[2]).read_text(errors='replace'))
    if cause is None:
        return 1
    print(cause)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
