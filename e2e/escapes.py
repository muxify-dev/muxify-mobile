"""Escape records: a bug that went through every layer, written at the test that now reproduces it.

    python3 -I e2e/escapes.py                 the lint of every record, which `pnpm lint` runs
    python3 -I e2e/escapes.py report          every record, by the layer that should have caught it
    python3 -I e2e/escapes.py open <check>    the open record of an e2e check (e2e/run.sh asks), if any
    python3 -I e2e/escapes.py expected <check> <log>
                                              holds when the log failed as the check's open record says

An escape is a bug that a full run, a review or a user found after its change merged. Its record says which layer
should have caught it, so the report shows which layer to make better. The fields, each required:

    date    the day it was found: 2026-12-05
    bug     what the user saw
    found   how it was found: full-run, review or user
    layer   the layer that should have caught it: lint, unit, contract, harness, e2e or live
    state   open (the bug is not fixed yet) or fixed

A record is a block of comment lines, one field on each, and a line that starts with `//   ` (`#   `) goes on with
the field above:

- At a Jest test: `// escape <field>: <value>` lines just above its `it(` or `test(`. An open record is on an
  expected failure, `it.failing(` or `test.failing(`, never a skip: a skip hides the test, and an expected failure
  fails when the test starts to pass, so the fix must also set the state to fixed and drop `.failing`.
- At an e2e check: `# escape <field>: <value>` lines (`//` in a .ts) anywhere in its file. An open one also has
  `fails`: text of the `FAIL:` line that the bug gives. e2e/run.sh gives the check the verdict XFAIL when a `FAIL:`
  line of its log has that text, and FAIL when it passes or fails at another step: a check that breaks before it
  reaches the bug does not reproduce it.

A fixed record stays, as the history of that layer's holes. The lint fails a record with a missing or bad field, an
open Jest record that is not on `.failing`, a fixed one that is, a `.failing` test with no open record, and an
open e2e record with no `fails`.
"""

import datetime
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
FIELDS = ('date', 'bug', 'found', 'layer', 'state')
FOUND = ('full-run', 'review', 'user')
LAYERS = ('lint', 'unit', 'contract', 'harness', 'e2e', 'live')
STATES = ('open', 'fixed')
FIELD = re.compile(r'^\s*(?:#|//) escape (\w+): (.*)$')
MORE = re.compile(r'^\s*(?:#|//)   \s*(\S.*)$')
TEST = re.compile(r'^\s*(?:it|test)(\.failing|\.skip|\.only)?\s*\(')
FAILING = re.compile(r'^\s*(?:it|test)\.failing\s*\(')
JEST = ('src/**/*.test.ts', 'src/**/*.test.tsx', 'e2e/*.test.ts')
E2E = ('e2e/*.sh', 'e2e/*.ad')


def problems_of(fields):
    out = ['it has no %s' % name for name in FIELDS if not fields.get(name)]
    out += ['%s is not a field' % name for name in fields if name not in FIELDS + ('fails', 'where', 'test', 'line')]
    for name, allowed in (('found', FOUND), ('layer', LAYERS), ('state', STATES)):
        if fields.get(name) and fields[name] not in allowed:
            out.append('its %s is %r, not one of %s' % (name, fields[name], ', '.join(allowed)))
    if fields.get('date'):
        try:
            datetime.date.fromisoformat(fields['date'])
        except ValueError:
            out.append('its date %r is not YYYY-MM-DD' % fields['date'])
    return out


def blocks(path, root):
    """Each record of a file, with `where` and, for a Jest file, `test`: the line of the test call just after it, or
    None. Also every `.failing` test line of the file, so the lint can find one with no record."""
    records, failing, fields, last = [], [], None, None
    lines = path.read_text().splitlines()
    relative = path.relative_to(root).as_posix()
    for number, line in enumerate(lines + [''], 1):
        if FAILING.match(line):
            failing.append(number)
        field = FIELD.match(line)
        if field:
            if fields is None:
                fields = {'where': '%s:%d' % (relative, number)}
            last = field.group(1)
            fields[last] = field.group(2).strip()
            continue
        more = MORE.match(line)
        if fields is not None and more and last:
            fields[last] += ' ' + more.group(1)
            continue
        if fields is not None:
            fields['test'], fields['line'] = (line, number) if TEST.match(line) else (None, None)
            records.append(fields)
        fields, last = None, None
    return records, failing


def files(root, patterns):
    return sorted({path for pattern in patterns for path in root.glob(pattern) if path.is_file()})


def records(root=ROOT):
    """Every record, as (record, problems)."""
    out = []
    for path in files(root, JEST):
        found, failing = blocks(path, root)
        excused = {record['line'] for record in found if record.get('state') == 'open'}
        for record in found:
            problems = problems_of(record)
            test = record['test']
            if test is None:
                problems.append('it is not just above an it( or test( call')
            elif record.get('state') == 'open' and not FAILING.match(test):
                problems.append('it is open, so its test must be it.failing( or test.failing(, an expected failure, '
                                'not a skip')
            elif record.get('state') == 'fixed' and FAILING.match(test):
                problems.append('it is fixed, so its test must be a plain it( or test(, not .failing')
            out.append((record, problems))
        for number in failing:
            if number not in excused:
                out.append(({'where': '%s:%d' % (path.relative_to(root).as_posix(), number)},
                            ['this .failing test has no open escape record just above it. Write the record, or make '
                             'the test pass']))
    for path in files(root, E2E):
        for record in blocks(path, root)[0]:
            found = problems_of(record)
            if record.get('state') == 'open' and not record.get('fails'):
                found.append('it is open, so it needs `fails`: text of the FAIL: line that the bug gives')
            out.append((record, found))
    return out


def problems(root=ROOT):
    return ['The escape record at %s: %s.' % (record['where'], problem)
            for record, found in records(root) for problem in found]


def open_record(root, check):
    """The open record of an e2e check, by its e2e/run.sh name, or None."""
    names = [check + '.sh'] if not check.startswith('jest:') else []
    for name in names:
        path = root/'e2e'/name
        if path.exists():
            for record in blocks(path, root)[0]:
                if record.get('state') == 'open' and not problems_of(record):
                    return record
    return None


def expected(record, log):
    """Whether a `FAIL:` line of the log has the record's `fails` text: the check failed at its bug."""
    return bool(record.get('fails')) and any(line.startswith('FAIL:') and record['fails'] in line
               for line in (text.split('] ', 1)[-1] for text in log.splitlines()))


def report(root=ROOT):
    rows = [record for record, _ in records(root) if 'layer' in record]
    if not rows:
        return 'No escape records.'
    out = []
    for layer in LAYERS:
        mine = sorted((record for record in rows if record.get('layer') == layer), key=lambda r: r.get('date', ''))
        if mine:
            out.append('%s: %d (%d open)' % (layer, len(mine), sum(r.get('state') == 'open' for r in mine)))
            out += ['  %s %-5s %-8s %s  (%s)' % (r.get('date'), r.get('state'), r.get('found'), r.get('bug'), r['where'])
                    for r in mine]
    return '\n'.join(out)


def main(argv):
    if argv == ['report']:
        print(report())
        return 0
    if argv[:1] == ['open'] and len(argv) == 2:
        record = open_record(ROOT, argv[1])
        if record is None:
            return 1
        print(json.dumps(record))
        return 0
    if argv[:1] == ['expected'] and len(argv) == 3:
        record = open_record(ROOT, argv[1])
        return 0 if record is not None and expected(record, pathlib.Path(argv[2]).read_text(errors='replace')) else 1
    if argv:
        print(__doc__.split('\n\n')[1], file=sys.stderr)
        return 2
    found = problems()
    for problem in found:
        print(problem, file=sys.stderr)
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
