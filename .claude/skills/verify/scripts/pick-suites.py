#!/usr/bin/env python3
"""Names the e2e suites to run for the changed files: the suites that prove them, and the smoke suite.

    pick-suites.py              suites for the files changed against master, committed or not
    pick-suites.py PATH ...     suites for these repo-relative paths
    pick-suites.py --check      fails when a suite is in no feature file, has no proves line,
                                or has a proves glob that matches no tracked file

Each suite names the files it proves in its own header, next to `# e2e device: ipad`:
`# e2e proves: `src/a.ts` `src/b/*``, and `// e2e proves: ...` in a jest: suite (e2e/<name>.test.ts).
A value is an fnmatch glob from the repo root; `*` also matches `/`.
Output: the suites whose proves globs match a changed file, the suites that a changed e2e file belongs
to (e2e/<suite>.sh, e2e/<name>.test.ts, an .ad replay), and SMOKE, which runs whenever a counted file
changed. A suite whose header has `# e2e device: ipad` runs on the iPad simulator: a line gives its
command. A suite that the branch changed itself (its own .sh, .swift or .ts file, or a file under e2e/<suite>/)
also gets a `repeat:` line: the command that proves it with 5 runs under load (`--repeat 5`, MUXIFY_E2E_TIME_SCALE=2).
For changed src/ files it prints the Jest command, which needs no simulator. A counted
path that no suite proves goes to stderr: grep e2e/*.sh for its terms, and add it to a proves line.
The feature files in ../features/ group the suites by feature with a `Suites:` line. They do not pick.
"""

import fnmatch
import pathlib
import re
import subprocess
import sys

SKILL = pathlib.Path(__file__).resolve().parents[1]
REPO = SKILL.parents[2]
FEATURES = SKILL/'features'
E2E = REPO/'e2e'
# The smoke suite: it opens Home, a Host Screen and the Terminal Screen, types, and goes back
# (journey:open-session). It runs with the suites of every change.
SMOKE = 'ls-round-trip'
# Only these change what the app or a suite does; a doc or a skill needs no suite.
COUNTED = ('src/', 'modules/', 'patches/', 'ios/', 'e2e/', 'app.json', 'package.json')
# A change here needs a new Debug build before a suite can see it.
NATIVE = ('modules/', 'patches/', 'ios/', 'app.json', 'package.json')
# The header lines are in the first lines of the suite's file.
HEADER_LINES = 40
# A changed suite must pass this many runs in a row, with the time scale below, before merge.
REPEATS = 5
TIME_SCALE = 2


def values(text, label):
    line = next((line for line in text.splitlines() if line.startswith(label + ':')), '')
    return re.findall(r'`([^`]+)`', line)


def feature_suites():
    """Each feature file's `Suites:` line, by feature."""
    return {path.stem: values(path.read_text(), 'Suites') for path in sorted(FEATURES.glob('*.md')) if path.name != 'README.md'}


def suite_file(suite):
    return E2E/(suite[5:] + '.test.ts' if suite.startswith('jest:') else suite + '.sh')


def header(suite):
    path = suite_file(suite)
    return path.read_text().splitlines()[:HEADER_LINES] if path.exists() else []


def proves(suite):
    """The globs of the suite's `e2e proves:` line, or None when it has none."""
    line = next((line for line in header(suite) if re.match(r'(#|//) e2e proves:', line)), None)
    return None if line is None else re.findall(r'`([^`]+)`', line)


def ipad_suites(suites):
    return [suite for suite in suites if '# e2e device: ipad' in header(suite)]


def every_suite():
    out = subprocess.run(['bash', str(E2E/'run.sh'), '--list'], cwd=REPO, capture_output=True, text=True, check=True).stdout
    return out.split()


def git_lines(*args):
    return subprocess.run(['git', *args], cwd=REPO, capture_output=True, text=True, check=True).stdout.splitlines()


def changed_files():
    # The branch merges into origin/master (AGENTS.md, "Before merge"). A local master that is behind it adds the
    # files of every commit it lacks, and so suites the branch never touched.
    upstream = 'origin/master' if git_lines('rev-parse', '--verify', '-q', 'origin/master') else 'master'
    base = git_lines('merge-base', upstream, 'HEAD')[0]
    files = set(git_lines('diff', '--name-only', base))
    files |= set(git_lines('ls-files', '--others', '--exclude-standard'))
    return sorted(files)


def own_suites(path, suites):
    """The suites that a changed file under e2e/ is part of: its own name, or the scripts that run it."""
    parts = pathlib.PurePath(path).parts
    if len(parts) > 2 and parts[1] in suites:
        return [parts[1]]
    name = parts[-1]
    stem = name.split('.')[0]
    if stem in suites:
        return [stem]
    if 'jest:' + stem in suites:
        return ['jest:' + stem]
    if name.endswith('.ad'):
        return [p.stem for p in E2E.glob('*.sh') if name in p.read_text() and p.stem in suites]
    return []


def check():
    suites = every_suite()
    grouped = {suite for named in feature_suites().values() for suite in named}
    bad = False

    def report(line):
        nonlocal bad
        bad = True
        print(line)
    for suite in sorted(set(suites) - grouped):
        report('no feature file names suite %s' % suite)
    for suite in sorted(grouped - set(suites)):
        report('a feature file names %s, which bash e2e/run.sh --list does not list' % suite)
    for name, named in feature_suites().items():
        if not named:
            report('%s.md has no Suites: line' % name)
    tracked = git_lines('ls-files', '--cached', '--others', '--exclude-standard')
    for suite in suites:
        globs = proves(suite)
        if globs is None:
            report('suite %s has no `e2e proves:` line in the header of %s' % (suite, suite_file(suite).relative_to(REPO)))
            continue
        for glob in globs:
            if not any(fnmatch.fnmatch(path, glob) for path in tracked):
                report('suite %s proves `%s`, which matches no tracked file' % (suite, glob))
    if SMOKE not in suites or SMOKE in ipad_suites(suites):
        report('the smoke suite %s is not an iPhone suite of bash e2e/run.sh --list' % SMOKE)
    return 1 if bad else 0


def is_unit_test(path):
    return path.startswith('src/') and re.search(r'\.test\.tsx?$', path) is not None


def main(args):
    if args == ['--check']:
        return check()
    paths = [path for path in args or changed_files() if path.startswith(COUNTED) and not path.endswith('.md')]
    if not paths:
        print('no changed file under %s: no suite to run' % ' '.join(COUNTED))
        return 0
    suites = every_suite()
    globs = {suite: proves(suite) or [] for suite in suites}
    picked, unproven, changed = [], [], []
    for path in paths:
        mine = own_suites(path, suites) if path.startswith('e2e/') else []
        hits = [suite for suite in suites if any(fnmatch.fnmatch(path, glob) for glob in globs[suite])]
        if hits:
            print('%s: %s' % (path, ' '.join(hits)))
        if mine:
            print('%s: changed suite %s' % (path, ' '.join(mine)))
        elif not hits and not is_unit_test(path):
            unproven.append(path)
        changed += [suite for suite in mine if suite not in changed]
        picked += [suite for suite in dict.fromkeys(mine + hits) if suite not in picked]
    if SMOKE not in picked:
        picked.append(SMOKE)
    print('smoke: %s runs with every change' % SMOKE)
    iphone = [suite for suite in picked if suite not in ipad_suites(picked) and not suite.startswith('jest:')]
    ipad = ipad_suites(picked)
    jest = [suite for suite in picked if suite.startswith('jest:')]
    if iphone:
        print('iphone: scripts/ios-sim run iphone -- bash e2e/run.sh %s' % ' '.join(iphone))
    if ipad:
        print('ipad: these suites run on the iPad simulator: scripts/ios-sim run ipad -- bash e2e/run.sh %s' % ' '.join(ipad))
    if jest:
        print('jest: these suites need no simulator: bash e2e/run.sh %s' % ' '.join(jest))
    repeat = 'bash e2e/run.sh --repeat %d' % REPEATS
    scaled = 'env MUXIFY_E2E_TIME_SCALE=%d %s' % (TIME_SCALE, repeat)
    for label, device, command in (('iphone', 'iphone', scaled), ('ipad', 'ipad', scaled), ('jest', None, repeat)):
        group = [suite for suite in changed if (
            suite.startswith('jest:') if device is None
            else not suite.startswith('jest:') and (suite in ipad_suites(changed)) == (device == 'ipad'))]
        if group:
            print('repeat %s: changed suites, %d runs each: %s%s %s' % (
                label, REPEATS, 'scripts/ios-sim run %s -- ' % device if device else '', command, ' '.join(group)))
    code = [path for path in paths if path.startswith('src/') and re.search(r'\.tsx?$', path)]
    if code:
        print('unit: pnpm exec jest --findRelatedTests %s' % ' '.join(code))
    native = [path for path in paths if path.startswith(NATIVE)]
    if native:
        print('native change (%s): build and install the Debug app before a suite: scripts/ios-sim run iphone -- bash scripts/build-app.sh' % ' '.join(native))
        if ipad:
            print('native change: and on the iPad before its suites: scripts/ios-sim run ipad -- bash scripts/build-app.sh')
    for path in unproven:
        print('no suite proves %s' % path, file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
