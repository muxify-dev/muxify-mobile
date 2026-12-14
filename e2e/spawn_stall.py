"""How long the simulator started no process, when it stalled, for e2e/run.sh.

    python3 -I e2e/spawn_stall.py since <epoch seconds> <simulator udid>

prints the whole seconds of the longest stall since that time, and 0 when there was none.

On a Mac with a high load, the simulator can stop starting processes for minutes: every process that it starts in
that time waits between xpcproxy_sim and its exec, the app and the system daemons alike, and all go on within
1 s. On 2026-12-14, under a load of 220 to 780 on 12 CPUs, chat-view failed three times in this way. Twice the
app's own process took 88 s and 172 s to start, at an open. Once the app's main thread waited 43 s for the pasteboard
daemon, which UIKit asks for when a text field takes the keyboard, while the daemon waited 42 s to start. The app
was not at fault, so each failure says nothing about the app or the suite, and e2e/run.sh gives it a second try,
as after a sleep of this Mac (e2e/slept.py).

A stall is STALLED or more processes that each took STALL_S or more to start and went on within 1 s of each other. One
slow process alone is no stall: some daemons wait to start for their own reasons, for up to 30 minutes. A start of
the app normally takes 0.012 s (the median of 428 starts on 2026-12-14).

launchd_sim logs `xpcproxy_sim spawned with pid N` when it asks for a process, and `Successfully spawned <name>[N]`
when the exec is done, before dyld runs any code of the process. MUXIFY_E2E_SIM_LOG_FILE, when set, holds that log in
place of the simulator's, so that a test can make a stall.
"""

import datetime
import os
import re
import subprocess
import sys

STALL_S = 10
STALLED = 3
LINE = re.compile(r'^(\S+ \S+) .* \[(\d+)\]:\] (xpcproxy_sim spawned with pid|Successfully spawned) ')


def simulator_log(since, device):
    """launchd_sim's lines about the processes it started since the epoch seconds `since`."""
    fake = os.environ.get('MUXIFY_E2E_SIM_LOG_FILE')
    if fake:
        with open(fake) as file:
            return file.read()
    if not device:
        return ''
    start = datetime.datetime.fromtimestamp(since).strftime('%Y-%m-%d %H:%M:%S')
    predicate = ('process == "launchd_sim" AND (eventMessage CONTAINS "xpcproxy_sim spawned"'
                 ' OR eventMessage CONTAINS "Successfully spawned")')
    try:
        done = subprocess.run(['xcrun', 'simctl', 'spawn', device, 'log', 'show', '--style', 'compact', '--start', start,
                               '--predicate', predicate], capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired:
        return ''
    return done.stdout


def longest_stall(log):
    """The seconds of the longest stall in the text of launchd_sim's log, or 0."""
    asked = {}
    slow = []  # (when it ended, seconds) of each slow start
    for line in log.splitlines():
        match = LINE.match(line)
        if not match:
            continue
        at = datetime.datetime.strptime(match[1], '%Y-%m-%d %H:%M:%S.%f')
        if match[3].startswith('xpcproxy'):
            asked[match[2]] = at
        elif match[2] in asked:
            seconds = (at - asked.pop(match[2])).total_seconds()
            if seconds >= STALL_S:
                slow.append((at, seconds))
    second = datetime.timedelta(seconds=1)
    stalls = [[s for e, s in slow if abs(e - end) <= second] for end, _ in slow]
    return max((max(starts) for starts in stalls if len(starts) >= STALLED), default=0)


def main(argv):
    if len(argv) != 4 or argv[1] != 'since':
        sys.exit(__doc__)
    print(int(longest_stall(simulator_log(float(argv[2]), argv[3]))))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
