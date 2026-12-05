"""The e2e budget: it keeps the e2e checks to what only the running app can show.

    python3 -I e2e/budget.py                            the lint
    python3 -I e2e/budget.py order <seed> <suite>...    the order e2e/run.sh runs the suites in

`pnpm lint` runs the lint, so CI fails a change that breaks it. It reads the checks as source and launches nothing.

A check is a suite of `bash e2e/run.sh --list`, except that `ad-bundle` counts as each .ad replay that `pnpm e2e`
runs. The rules:

1. Each check names the catalogue entry that it proves, with one `# e2e: <kind>:<name>` line (`// e2e:` in a .ts).
   An entry of e2e/catalogue.json says what only the running app can show there: a seam with another program, a
   journey, a gesture, drawing, keyboard focus or a speed limit. A behaviour that Jest can see gets a Jest test.
2. An entry has at most its `limit` of checks, and at least one. A new behaviour of an entry extends the entry's
   check; a new kind of seam is a new entry, in the same change, so the reviewer sees it.
3. The number of checks equals `checks` in e2e/budget.json. A new check raises it in the same change, and a removed
   check lowers it, so the room it leaves does not fill again unseen.

The checks that were there before the catalogue are in `backlog` of e2e/budget.json until they name an entry. The
backlog only goes down: a check in it that names an entry, or a name that is no check, fails.
"""

import json
import pathlib
import random
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
CATALOGUE = 'e2e/catalogue.json'
BUDGET = 'e2e/budget.json'

KINDS = {
    'seam': 'where the app meets another program or system: tmux, the Host Server, SSH, iOS',
    'journey': 'one user path across many seams, for one main area',
    'gesture': 'a real touch gesture, which a Jest test cannot make',
    'drawing': 'a layout mechanism: where views go and what size they are on a real screen',
    'focus': 'which field has the keyboard, and where the keyboard is',
    'perf': 'a speed limit of the running app',
}
# The line that makes an e2e/*.sh a suite; e2e/run.sh looks for the same one.
SUITE_LINE = '[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash'
MARK = re.compile(r'^\s*(?:#|//)\s*e2e:\s*(\S*)')


def checks(root):
    """Each check, by its file name in e2e/."""
    e2e = root/'e2e'
    found = [path.name for path in sorted(e2e.glob('*.sh')) if any(line.startswith(SUITE_LINE) for line in
                                                                     path.read_text().splitlines())]
    found += [path.name for path in sorted(e2e.glob('*.test.ts')) if not (e2e/path.name.replace('.test.ts', '.sh')).exists()]
    script = json.loads((root/'package.json').read_text())['scripts'].get('e2e', '')
    found += [path.name for path in (root/name for name in re.findall(r'\S+\.ad\b', script)) if path.exists()]
    return found


def marks(root, check):
    return [match.group(1) for line in (root/'e2e'/check).read_text().splitlines() if (match := MARK.match(line))]


def problems(root=ROOT):
    entries = json.loads((root/CATALOGUE).read_text())
    budget = json.loads((root/BUDGET).read_text())
    backlog = budget['backlog']
    out = []
    for entry, fields in entries.items():
        if entry.split(':', 1)[0] not in KINDS or ':' not in entry:
            out.append('%s in %s does not start with a kind. Name it <kind>:<name>, with a kind of: %s.'
                       % (entry, CATALOGUE, ', '.join(KINDS)))
        if not isinstance(fields.get('limit'), int) or fields['limit'] < 1 or not fields.get('proves'):
            out.append('%s in %s needs a limit of 1 or more and a `proves` that says what only the running app '
                       'shows there.' % (entry, CATALOGUE))
    found = checks(root)
    counts = dict.fromkeys(entries, 0)
    for check in found:
        named = marks(root, check)
        if check in backlog:
            if named:
                out.append('%s names %s and is still in the backlog of %s. Remove it from the backlog.'
                           % (check, named[0], BUDGET))
            continue
        if len(named) != 1:
            out.append('e2e/%s names %s catalogue entries. Give it one `e2e: <kind>:<name>` line with the entry of %s '
                       'that it proves. When Jest can see the behaviour, prove it there instead.'
                       % (check, len(named), CATALOGUE))
        elif named[0] not in entries:
            out.append('e2e/%s names %s, which is not in %s. Use an entry of the catalogue, or add the entry with its '
                       'limit in this change.' % (check, named[0], CATALOGUE))
        else:
            counts[named[0]] += 1
    for name in backlog:
        if name not in found:
            out.append('%s is in the backlog of %s but is no check. Remove it from the backlog.' % (name, BUDGET))
    for entry, have in counts.items():
        limit = entries[entry].get('limit')
        if have == 0:
            out.append('%s in %s has no check. Remove the entry, or name it in the check that proves it.'
                       % (entry, CATALOGUE))
        elif isinstance(limit, int) and have > limit:
            out.append('%s has %d checks and its limit is %d. Extend the existing check, or raise the limit in %s in '
                       'this change.' % (entry, have, limit, CATALOGUE))
    if len(found) > budget['checks']:
        out.append('There are %d e2e checks and the budget is %d. Prove the new behaviour with a Jest test, or, when '
                   'only the running app can show it, set checks to %d in %s in this change, so the reviewer sees it.'
                   % (len(found), budget['checks'], len(found), BUDGET))
    elif len(found) < budget['checks']:
        out.append('There are %d e2e checks and the budget is %d. Set checks to %d in %s, so the room does not fill '
                   'again.' % (len(found), budget['checks'], len(found), BUDGET))
    return out


def kinds_of(root, suite):
    """The kinds of the entries that a suite of e2e/run.sh proves: `ad-bundle` proves those of its .ad replays."""
    if suite == 'ad-bundle':
        files = [name for name in checks(root) if name.endswith('.ad')]
    elif suite.startswith('jest:'):
        files = [suite[len('jest:'):] + '.test.ts']
    else:
        files = [suite + '.sh']
    return {entry.split(':', 1)[0] for name in files if (root/'e2e'/name).exists() for entry in marks(root, name)}


def order(root, suites, seed):
    """The suites in a random order that the seed fixes, so a failure that needs another suite first comes back with
    the same seed. A speed limit (kind perf) runs after every other suite, so the others' load is gone."""
    shuffled = list(suites)
    random.Random(seed).shuffle(shuffled)
    return sorted(shuffled, key=lambda suite: 'perf' in kinds_of(root, suite))


def main(argv=()):
    if argv[:1] == ['order'] and len(argv) >= 2:
        print('\n'.join(order(ROOT, argv[2:], argv[1])))
        return 0
    found = problems()
    for problem in found:
        print(problem, file=sys.stderr)
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
