"""The clock lint: app code reads time and starts timers only through the Clock of src/lib/clock.ts.

    python3 -I scripts/check_clock.py            check, which `pnpm lint` runs
    python3 -I scripts/check_clock.py --update   write today's counts as the baseline

A module that calls Date.now() or setTimeout() itself can be tested only in real time: its test waits, or it fakes
the whole runtime's timers. A module that takes a Clock gets the test clock (src/lib/test-clock.ts), and its delays
become assertions. So a direct read of time in src/ fails, outside the clock itself and the tests.

A direct read is `Date.now(`, `new Date()`, `setTimeout(`, `setInterval(` or `performance.now(`. One that must stay,
such as the time stamp of a log line, has a `// clock: <why>` comment on its line or the line above.

The files had many direct reads when this lint came. scripts/clock-baseline.json holds how many each file may still
have, and it only goes down: a file over its number fails, and a file under it asks for the lower number.
"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
BASELINE = 'scripts/clock-baseline.json'
DIRECT = re.compile(r'\bDate\.now\(|\bnew Date\(\)|(?<![.\w])setTimeout\(|(?<![.\w])setInterval\(|\bperformance\.now\(')
MARKER = '// clock:'
# The clock itself, and what only tests load.
EXEMPT = ('src/lib/clock.ts', 'src/lib/test-clock.ts', 'src/test-support/')


def counts(root=ROOT):
    """For each app file with direct reads, their line numbers."""
    found = {}
    for path in sorted((root/'src').rglob('*')):
        name = path.relative_to(root).as_posix()
        if path.suffix not in ('.ts', '.tsx') or '.test.' in path.name or name.startswith(EXEMPT):
            continue
        lines = path.read_text().splitlines()
        for number, line in enumerate(lines, 1):
            code = line.split('//', 1)[0]
            if code.lstrip().startswith('*') or not DIRECT.search(code):
                continue
            if MARKER in line or (number > 1 and lines[number - 2].strip().startswith(MARKER)):
                continue
            found.setdefault(name, []).append(number)
    return found


def problems(root=ROOT):
    baseline = json.loads((root/BASELINE).read_text())
    found = counts(root)
    out = []
    for name in sorted(set(found) | set(baseline)):
        have, allowed = len(found.get(name, [])), baseline.get(name, 0)
        if have > allowed:
            out.append('%s reads time directly at line %s. Take a Clock (src/lib/clock.ts), with systemClock as the '
                       'default, and use the test clock in its test. When the read must stay, say why with a %r '
                       'comment.' % (name, ', '.join(map(str, found[name])), MARKER))
        elif have < allowed:
            out.append('%s has %d direct reads of time and %s allows %d. Run python3 -I scripts/check_clock.py '
                       '--update.' % (name, have, BASELINE, allowed))
    return out


def main(argv):
    if argv == ['--update']:
        found = counts()
        (ROOT/BASELINE).write_text(json.dumps({name: len(lines) for name, lines in found.items()}, indent=1) + '\n')
        print('%d direct reads of time left in %d files' % (sum(map(len, found.values())), len(found)))
        return 0
    found = problems()
    for problem in found:
        print(problem, file=sys.stderr)
    if not found:
        left = json.loads((ROOT/BASELINE).read_text())
        print('%d direct reads of time left in %d files' % (sum(left.values()), len(left)))
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
