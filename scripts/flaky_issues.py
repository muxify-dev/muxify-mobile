"""One GitHub issue per flaky check: what scripts/full-run.sh does with a FLAKY suite after a full run.

    python3 -I scripts/flaky_issues.py verdict <state folder> <worktree>
    python3 -I scripts/flaky_issues.py report <state folder> <worktree> --commit <sha> [--unlimited]
    python3 -I scripts/flaky_issues.py tool <state folder> <worktree>

Both read `<state folder>/devices`, with a line "<device> <build exit> <run>" for each simulator and for the jest group,
and the `results.json` of each run in `<worktree>/build/e2e/runs/`. `verdict` prints `fail` when a suite failed (a TOOL suite did not: see `tool`), a
build failed, a simulator was never free or a run left no results, or `pass`. A FLAKY suite does not fail the run: it
goes to its own issue. `report` keeps the issues. The contract is the same in the desktop repo (scripts/flaky_issues.py
there). The check of a mobile run is the suite, because its verdicts are per suite:

- A flaky suite has one issue: label `flaky`, title `Flaky: <suite>`, and the marker `<!-- muxify-flaky: <suite> -->`
  in its body. The issue is found by the marker, so a second report never opens a second issue.
- A run that sees the suite FLAKY on a simulator rewrites the issue body: first seen, last seen, times seen, the first
  failure symptom, and the run and the commit. It adds no comment. A run is counted once, however often it is reported.
- A closed issue whose suite is FLAKY again is reopened, with one comment that says the flake came back.
- A person closes the issue, with the PR that fixes the flake. A passed suite never closes it.
- An unlimited run (--unlimited) closes, with a comment, each open issue whose suite is not in
  `bash e2e/run.sh --list` of the worktree any more.

A TOOL suite failed because agent-device failed (e2e/failure_cause.py), not the app or the suite. It does not fail
the run, and it has no issue: a run that fails for another reason still lists it. `tool` appends each TOOL row of the
runs to `<state folder>/tool-failures.tsv` (a run and a suite once), and prints the count for each suite and cause, so
that the counts can back a report to the agent-device maintainers. It is the one place where the run shows a TOOL suite
that no other failure surrounds.

With MUXIFY_FULL_RUN_DRY_RUN=1 each gh command that writes is printed and not run. MUXIFY_FULL_RUN_GH_REPO names
the repository for gh (default: the one of the current folder)."""

import argparse
import json
import os
import pathlib
import re
import shlex
import subprocess
import sys
import time

LABEL = 'flaky'
MARKER = re.compile(r'<!-- muxify-flaky: (.+?) -->')
STATE = re.compile(r'<!-- muxify-flaky-state: (\{.*?\}) -->')
SYMPTOM_LINES = 12
OK = ('PASS', 'XFAIL', 'FLAKY', 'TOOL')


def device_runs(state, tree):
    """[(device, build exit, run, rows)] of `devices`: rows are the results.json of the run, None when it has none."""
    found = []
    for line in pathlib.Path(state, 'devices').read_text().splitlines():
        device, build, run = line.split()
        try:
            rows = json.loads(pathlib.Path(tree, 'build/e2e/runs', run, 'results.json').read_text())
        except (OSError, ValueError):
            rows = None
        found.append((device, build, run, rows))
    return found


def run_failed(runs):
    """Whether a suite failed, or a run could not give a verdict. FLAKY, XFAIL and TOOL suites do not fail the run."""
    return any(build != '0' or rows is None or any(row['verdict'] not in OK for row in rows)
               for _, build, _, rows in runs)


def symptom_of(tree, run, suite):
    """The first failure of the suite in the run: its FAIL lines, or the end of the log of its first attempt."""
    log = pathlib.Path(tree, 'build/e2e/runs', run, suite.replace(':', '-') + '.log')
    try:
        lines = log.read_text(errors='replace').splitlines()
    except OSError:
        return ''
    fails = [line for line in lines if 'FAIL' in line]
    return '\n'.join((fails or lines[-SYMPTOM_LINES:])[:SYMPTOM_LINES])


def flaky_suites(runs, tree):
    """{suite: (symptom, run)} of the first simulator or group run that saw it FLAKY."""
    found = {}
    for _, _, run, rows in runs:
        for row in rows or []:
            if row['verdict'] == 'FLAKY':
                found.setdefault(row['suite'], (symptom_of(tree, run, row['suite']), run))
    return found


def tool_failures(runs):
    """[(run, suite, cause)] of the TOOL rows of the runs."""
    return [(run, row['suite'], row.get('cause') or '?') for _, _, run, rows in runs for row in rows or []
            if row['verdict'] == 'TOOL']


def record_tool_failures(state, failures):
    """Appends the failures that `tool-failures.tsv` of the state folder does not have, and returns its lines:
    (run, suite, cause). A run is counted once, however often it is reported."""
    path = pathlib.Path(state, 'tool-failures.tsv')
    have = [tuple(line.split('\t')) for line in path.read_text().splitlines()] if path.exists() else []
    new = [one for one in failures if one not in have]
    if new:
        with path.open('a') as file:
            file.writelines('\t'.join(one) + '\n' for one in new)
    return have + new


def tool_counts(failures):
    """The lines of the count of TOOL failures for each suite and cause, the most first."""
    counts = {}
    for _, suite, cause in failures:
        counts[(suite, cause)] = counts.get((suite, cause), 0) + 1
    return ['TOOL: %d x %s: %s' % (count, suite, cause)
            for (suite, cause), count in sorted(counts.items(), key=lambda one: (-one[1], one[0]))]


class Gh:
    """gh on one repository (the current folder's when repo is empty). A read always runs. A write is printed, not
    run, when dry is true."""

    def __init__(self, repo, dry):
        self.prefix, self.dry = (['-R', repo] if repo else []), dry

    def read(self, *args):
        return subprocess.run(['gh', *self.prefix, *args], capture_output=True, text=True, check=True).stdout

    def write(self, *args):
        if self.dry:
            print('would run: gh' + ''.join(' ' + shlex.quote(arg) for arg in self.prefix + list(args)))
        else:
            subprocess.run(['gh', *self.prefix, *args], check=True, stdout=subprocess.DEVNULL)


def issues(gh):
    """{suite: (number, open, body)} of every issue with the label, found by its marker."""
    found = {}
    for one in json.loads(gh.read('issue', 'list', '--label', LABEL, '--state', 'all', '--limit', '1000',
                                  '--json', 'number,state,body') or '[]'):
        marker = MARKER.search(one['body'] or '')
        if marker:
            found[marker.group(1)] = (one['number'], one['state'].upper() == 'OPEN', one['body'])
    return found


def body_of(check, state):
    symptom = '\n'.join(state['symptom'].splitlines()[:SYMPTOM_LINES]) or '(no message)'
    return '\n'.join([
        '<!-- muxify-flaky: %s -->' % check,
        '<!-- muxify-flaky-state: %s -->' % json.dumps(state, sort_keys=True),
        'The suite `%s` failed in a full run of master, and passed on a rerun: it is FLAKY. Find the cause and fix it,'
        ' and close this issue with the PR that fixes it.' % check,
        '',
        '- First seen: %s, run `%s`, commit `%s`' % (state['first']['date'], state['first']['run'], state['first']['commit'][:12]),
        '- Last seen: %s, run `%s`, commit `%s`' % (state['last']['date'], state['last']['run'], state['last']['commit'][:12]),
        '- Times seen: %d' % state['times'],
        '',
        'The first failure symptom, from the first run that saw it:',
        '',
        '```',
        symptom,
        '```',
    ])


def next_state(old, symptom, seen):
    """The state after a run. The same run counts once, so a report that runs again changes nothing."""
    if old is None:
        return dict(first=seen, last=seen, times=1, symptom=symptom)
    if old['last']['run'] == seen['run']:
        return old
    return dict(first=old['first'], last=seen, times=old['times'] + 1, symptom=old['symptom'])


def report(gh, flaky, suites, commit, date, unlimited):
    """flaky: {suite: (symptom, run)} of this run. suites: the suites that master has."""
    known = issues(gh)
    labelled = None
    for check, (symptom, run) in sorted(flaky.items()):
        number, is_open, old = known.get(check, (None, False, None))
        match = STATE.search(old or '')
        state = next_state(json.loads(match.group(1)) if match else None, symptom, dict(date=date, run=run, commit=commit))
        body = body_of(check, state)
        if number is None:
            if labelled is None:
                labelled = LABEL in {one['name'] for one in json.loads(gh.read('label', 'list', '--limit', '1000', '--json', 'name'))}
                if not labelled:
                    gh.write('label', 'create', LABEL, '--color', 'FBCA04', '--description', 'A check that fails, then passes on a rerun')
            gh.write('issue', 'create', '--title', 'Flaky: %s' % check, '--label', LABEL, '--body', body)
            continue
        if body != old:
            gh.write('issue', 'edit', str(number), '--body', body)
        if not is_open:
            gh.write('issue', 'reopen', str(number), '--comment',
                     'The flake came back: run `%s` on commit `%s` saw `%s` FLAKY again.' % (run, commit[:12], check))
    if unlimited:
        for check, (number, is_open, _) in sorted(known.items()):
            if is_open and check not in flaky and check not in suites:
                gh.write('issue', 'close', str(number), '--comment',
                         '`%s` is not a suite on master any more (commit `%s`), so this flake is gone.' % (check, commit[:12]))


def master_suites(tree):
    return set(subprocess.run(['bash', 'e2e/run.sh', '--list'], cwd=tree, capture_output=True, text=True,
                              check=True).stdout.split())


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('command', choices=('verdict', 'report', 'tool'))
    parser.add_argument('state')
    parser.add_argument('tree')
    parser.add_argument('--commit')
    parser.add_argument('--unlimited', action='store_true')
    args = parser.parse_args(argv)
    runs = device_runs(args.state, args.tree)
    if args.command == 'verdict':
        print('fail' if run_failed(runs) else 'pass')
        return 0
    if args.command == 'tool':
        print('\n'.join(tool_counts(record_tool_failures(args.state, tool_failures(runs)))))
        return 0
    report(Gh(os.environ.get('MUXIFY_FULL_RUN_GH_REPO'), os.environ.get('MUXIFY_FULL_RUN_DRY_RUN') == '1'),
           flaky_suites(runs, args.tree), master_suites(args.tree) if args.unlimited else set(), args.commit,
           time.strftime('%Y-%m-%d', time.gmtime()), args.unlimited)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
