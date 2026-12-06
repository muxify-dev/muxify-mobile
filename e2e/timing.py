"""Time limits of the e2e suites: a warning when a suite that passed took longer than it usually does.

    python3 -I e2e/timing.py pace <suite> <seconds> <load-at-start> <load-at-end>   (e2e/run.sh asks)
    python3 -I e2e/timing.py update [<runs>...]   set each limit from the passed suites of the runs in <runs>
                                                 (default build/e2e/runs/; a worktree's runs are in its own build/)
    <suite command> | python3 -I e2e/timing.py stamp   (e2e/run.sh does this) put the seconds since the suite's start
                                                 before each line of its log: "[ 12s] ok: ..."
    python3 -I e2e/timing.py steps [<run>]       the steps that took longest in each suite of a run (default: the
                                                 newest in build/e2e/runs/), slowest suite first

e2e/timing.json maps a suite, by its e2e/run.sh name, to its limit in seconds. A suite that passes and takes longer
than its limit gets SLOW: a warning, and the run does not fail. A suite that becomes slow is a regression in the app or
in the suite, and a slow suite makes every run slower. A suite with no limit is not judged.

The limit is LIMIT_FACTOR times the median time of the suite's passes, from at least MIN_PASSES of them. Run `update`
after a full run, when a suite changed on purpose, and commit the limits that changed with the change that made them.

A loaded Mac makes every suite slower. When the 1-minute load average at the suite's start or end is above the CPU
count, `pace` does not judge the time. MUXIFY_E2E_TIME_SCALE, which a loaded or slow Mac sets, multiplies each limit.

A limit says that a suite became slow, not where. The stamps in its log say where: `steps` gives the longest gaps
between two lines of each suite, and the line that ended a gap is the work that took the time. A command whose output
is buffered (xcodebuild, Jest) prints in bursts, so its gaps are of the bursts, not of its tests.
"""

import json
import math
import os
import pathlib
import statistics
import re
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
# The same as the desktop's: a suite that takes half again its median time is slower than any normal run makes it.
LIMIT_FACTOR = 1.5
MIN_PASSES = 3
BUSY_LOAD = os.cpu_count()


def limits(root=ROOT):
    path = root/'e2e/timing.json'
    return json.loads(path.read_text()) if path.exists() else {}


def pace(seconds, limit, load, busy=BUSY_LOAD):
    """'SLOW' above the limit, 'within' at or below it, 'busy' when the load at the start or end was above busy, and
    None for a suite with no limit."""
    if limit is None:
        return None
    if max(load) > busy:
        return 'busy'
    return 'SLOW' if seconds > limit else 'within'


def passes(folders):
    """The seconds of each passed suite in every run of the folders."""
    out = {}
    for path in sorted(path for folder in folders for path in pathlib.Path(folder).glob('*/results.json')):
        try:
            rows = json.loads(path.read_text())
        except ValueError:
            continue
        for row in rows:
            if row.get('verdict') == 'PASS':
                out.setdefault(row['suite'], []).append(int(row['seconds']))
    return out


def computed(times, old=None):
    """The limits from the passes: each suite with MIN_PASSES or more gets a new limit, and the others keep theirs."""
    out = dict(old or {})
    for suite, seconds in times.items():
        if len(seconds) >= MIN_PASSES:
            out[suite] = math.ceil(statistics.median(seconds) * LIMIT_FACTOR)
    return dict(sorted(out.items()))


STAMP = re.compile(r'^\[ *(\d+)s\] (.*)$')
SLOWEST_STEPS = 3


def stamped(seconds, line):
    """A log line with the seconds since the suite's start before it."""
    return b'[%3ds] ' % seconds + line


def slowest(log, count=SLOWEST_STEPS):
    """The longest gaps between two stamped lines of a log, longest first: (seconds, the line before, the line after)."""
    lines = [(int(match[1]), match[2]) for match in map(STAMP.match, log.splitlines()) if match]
    gaps = [(after[0] - before[0], before[1], after[1]) for before, after in zip(lines, lines[1:])]
    return sorted(gaps, key=lambda gap: -gap[0])[:count]


def stamp(source, sink, clock=time.monotonic):
    start = clock()
    for line in iter(source.readline, b''):
        sink.write(stamped(int(clock() - start), line))
        sink.flush()


def steps(run):
    rows = json.loads((run/'results.json').read_text())
    for row in sorted(rows, key=lambda row: -int(row['seconds'])):
        log = run/('%s.log' % row['suite'].replace(':', '-'))
        print('%-7s %-26s %5ss' % (row['verdict'], row['suite'], row['seconds']))
        for seconds, before, after in slowest(log.read_text(errors='replace') if log.exists() else ''):
            print('    %4ds  %s\n           -> %s' % (seconds, before[:100], after[:100]))


def main(argv):
    if argv[:1] == ['pace'] and len(argv) == 5:
        suite, seconds, start, end = argv[1], int(argv[2]), float(argv[3]), float(argv[4])
        limit = limits().get(suite)
        scale = float(os.environ.get('MUXIFY_E2E_TIME_SCALE') or 1)
        verdict = pace(seconds, None if limit is None else limit * scale, (start, end))
        # The verdict for results.json, then the line for the run's output.
        print(verdict or '-')
        if verdict == 'SLOW':
            print('SLOW    %-26s %5ss, limit %gs (e2e/timing.json): a warning, the run does not fail'
                  % (suite, seconds, limit * scale))
        elif verdict == 'busy':
            print('        the load was %g, above %d: the time of %s is not judged' % (max(start, end), BUSY_LOAD, suite))
        return 0
    if argv[:1] == ['update']:
        folders = argv[1:] or [ROOT/'build/e2e/runs']
        (ROOT/'e2e/timing.json').write_text(json.dumps(computed(passes(folders), limits()), indent=1) + '\n')
        return 0
    if argv[:1] == ['stamp'] and len(argv) == 1:
        stamp(sys.stdin.buffer, sys.stdout.buffer)
        return 0
    if argv[:1] == ['steps'] and len(argv) <= 2:
        runs = sorted(path.parent for path in (ROOT/'build/e2e/runs').glob('*/results.json'))
        steps(pathlib.Path(argv[1]) if len(argv) == 2 else runs[-1])
        return 0
    print(__doc__.split('\n\n')[1], file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
