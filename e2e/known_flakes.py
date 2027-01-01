"""Known-flake records: a flake that no fix has ended yet, written at the e2e check that it belongs to.

    python3 -I e2e/known_flakes.py                       the lint of every record, which `pnpm lint` runs
    python3 -I e2e/known_flakes.py match <check> <log>   the record of <check> whose symptom <log> shows

A record is a debt, not a permission. It tells an agent who reads a failure that this failure is known, what causes
it, and how to make the check pass. e2e/run.sh fails the run on a FLAKY suite, unless the suite has a record whose
symptom the failed attempt's log matches, and the suite passed within the record's reruns. The fields, each required:

    symptom    a regular expression (re.search) that the failed attempt's output matches: the FAIL line or the
               wait_until line it fails with
    cause      the known or suspected cause of the failure
    certainty  how sure the cause is: known (reproduced and explained), likely (the evidence points at it) or guess
    remedy     how to make it pass: what to check before a rerun, what to do, and when it is a regression, not the flake
    reruns     how many reruns it may need: 1 or 2
    seen       the date of the last failure and its evidence: '2026-12-05 run 20261205T203243Z'
    issue      the GitHub issue that owns the flake until a fix ends it: '#168'. A flake that only a record names
               has no owner, and nobody fixes it

A record is a block of comment lines in the check's file, one field on each:

    # known-flake symptom: the sheet's rows
    # known-flake cause: ...
    #   (a line that starts with `#   ` goes on with the field above)

`//` takes the place of `#` in a .ts check. A record in a file of the harness (e2e/sandbox.sh, e2e/wait.sh, e2e/lib/)
is for a failure that any check can show, such as an app launch, and it applies to every check.

The lint fails a record that misses a field, has a field that is not valid, or was last seen more than STALE_DAYS days
ago: a flake that has not failed for that long is gone or too rare to excuse, so delete its record.
"""

import datetime
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
FIELDS = ('symptom', 'cause', 'certainty', 'remedy', 'reruns', 'seen', 'issue')
CERTAINTY = ('known', 'likely', 'guess')
RERUNS = (1, 2)
# The same as the desktop's: a record that nobody saw fail for 30 days of runs names a flake that is gone, or one too
# rare to excuse.
STALE_DAYS = 30
SEEN = re.compile(r'^(\d{4}-\d{2}-\d{2}) \S.*$')
ISSUE = re.compile(r'^#[1-9]\d*$')
FIELD = re.compile(r'^\s*(?:#|//) known-flake (\w+): (.*)$')
MORE = re.compile(r'^\s*(?:#|//)   \s*(\S.*)$')
HARNESS = ('sandbox.sh', 'wait.sh', 'lib/*')


def problems_of(fields, today=None):
    """What is wrong with one record's fields; empty when it is valid."""
    today = today or datetime.date.today()
    out = ['it has no %s' % name for name in FIELDS if not fields.get(name)]
    out += ['%s is not a field' % name for name in fields if name not in FIELDS]
    if fields.get('symptom'):
        try:
            re.compile(fields['symptom'])
        except re.error as error:
            out.append('its symptom is not a regular expression: %s' % error)
    if fields.get('certainty') and fields['certainty'] not in CERTAINTY:
        out.append('its certainty is %r, not one of %s' % (fields['certainty'], ', '.join(CERTAINTY)))
    if fields.get('reruns') and fields['reruns'] not in [str(n) for n in RERUNS]:
        out.append('its reruns is %r, not one of %s' % (fields['reruns'], ', '.join(map(str, RERUNS))))
    if fields.get('issue') and not ISSUE.match(fields['issue']):
        out.append('its issue %r is not "#<number>"' % fields['issue'])
    if fields.get('seen'):
        match = SEEN.match(fields['seen'])
        date = None
        if match:
            try:
                date = datetime.date.fromisoformat(match.group(1))
            except ValueError:
                pass
        if date is None:
            out.append('its seen %r is not "<YYYY-MM-DD> <evidence>"' % fields['seen'])
        elif date > today:
            out.append('it was seen on %s, after today' % date)
        elif (today - date).days > STALE_DAYS:
            out.append('it was last seen on %s, more than %d days ago. The flake is gone or too rare to excuse: delete '
                       'the record. If it failed since, set seen to the date and the evidence of that failure'
                       % (date, STALE_DAYS))
    return out


def records_in(path, root):
    """Each record of one file, as a dict of its fields with `where` (file:line)."""
    found, fields, last = [], None, None
    for number, line in enumerate(path.read_text().splitlines() + [''], 1):
        field = FIELD.match(line)
        if field:
            if fields is None:
                fields = {'where': '%s:%d' % (path.relative_to(root).as_posix(), number)}
            last = field.group(1)
            fields[last] = field.group(2).strip()
            continue
        more = MORE.match(line)
        if fields is not None and more and last:
            fields[last] += ' ' + more.group(1)
            continue
        if fields is not None:
            found.append(fields)
        fields, last = None, None
    return found


def harness_records(root):
    paths = sorted({path for pattern in HARNESS for path in (root/'e2e').glob(pattern) if path.is_file()})
    return [record for path in paths for record in records_in(path, root)]


def check_files(root, check):
    """The files of a check, by its e2e/run.sh name: `header` or `jest:control-mode`."""
    if check.startswith('jest:'):
        return [check[len('jest:'):] + '.test.ts']
    return [check + '.sh']


def records_of(root, check):
    """The records that can excuse a failure of a check: its own, then the harness's."""
    own = [record for name in check_files(root, check) if (root/'e2e'/name).exists()
           for record in records_in(root/'e2e'/name, root)]
    return own + harness_records(root)


def match(root, check, log, today=None):
    """The first valid record of a check whose symptom the log shows, or None."""
    for record in records_of(root, check):
        fields = {name: value for name, value in record.items() if name != 'where'}
        if not problems_of(fields, today) and re.search(record['symptom'], log):
            return record
    return None


def problems(root=ROOT, today=None):
    out = []
    paths = sorted((root/'e2e').glob('*.sh')) + sorted((root/'e2e').glob('*.ad')) + sorted((root/'e2e').glob('*.ts'))
    paths += sorted(path for path in (root/'e2e/lib').rglob('*') if path.is_file()) if (root/'e2e/lib').is_dir() else []
    for path in paths:
        for record in records_in(path, root):
            fields = {name: value for name, value in record.items() if name != 'where'}
            for problem in problems_of(fields, today):
                out.append('The known-flake record at %s: %s.' % (record['where'], problem))
    return out


def main(argv):
    if argv[:1] == ['match'] and len(argv) == 3:
        record = match(ROOT, argv[1], pathlib.Path(argv[2]).read_text(errors='replace'))
        if record is None:
            return 1
        print(json.dumps(record))
        return 0
    if argv:
        print(__doc__.split('\n\n')[1], file=sys.stderr)
        return 2
    found = problems()
    for problem in found:
        print(problem, file=sys.stderr)
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
