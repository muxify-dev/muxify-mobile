"""The clock lint: app code reads time and starts timers only through the Clock of src/lib/clock.ts.

    python3 -I scripts/check_clock.py   check, which `pnpm lint` runs

A module that calls Date.now() or setTimeout() itself can be tested only in real time: its test waits, or it fakes
the whole runtime's timers. A module that takes a Clock gets the test clock (src/lib/test-clock.ts), and its delays
become assertions. So a direct read of time in src/ fails, outside the clock itself and the tests.

A direct read is `Date.now(`, `new Date()`, `setTimeout(`, `setInterval(` or `performance.now(`. One that must stay,
such as the time stamp of a log line, has a `// clock: <why>` comment on its line or the line above.
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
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
    return ['%s reads time directly at line %s. Take a Clock (src/lib/clock.ts), with systemClock as the default, and '
            'use the test clock in its test. When the read must stay, say why with a %r comment.'
            % (name, ', '.join(map(str, lines)), MARKER) for name, lines in counts(root).items()]


def main():
    found = problems()
    for problem in found:
        print(problem, file=sys.stderr)
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())
