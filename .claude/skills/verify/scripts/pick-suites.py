#!/usr/bin/env python3
"""Names the e2e suites that guard the changed files, from the feature map in ../features/.

    pick-suites.py              suites for the files changed against master, committed or not
    pick-suites.py PATH ...     suites for these repo-relative paths
    pick-suites.py --check      fails when a suite of `bash e2e/run.sh --list` is in no feature file

Each feature file has one `Suites:` line and one `Guards:` line, each a list of backticked values.
A Guards value is an fnmatch glob from the repo root; `*` also matches `/`.
Output: one line per matched feature with its suites; run the one or two whose subject the change
touches. A changed suite file (e2e/<suite>.sh, e2e/<name>.test.ts, an .ad replay) names its own
suite. A suite whose header has `# e2e device: ipad` runs on the iPad simulator: a line gives its command. For changed src/ files it prints the Jest command, which needs no simulator. Paths that no
feature guards go to stderr: grep e2e/*.sh for their terms.
The README's Suites: and Guards: lines stand for the harness itself.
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
# Only these change what the app or a suite does; a doc or a skill needs no suite.
COUNTED = ('src/', 'modules/', 'patches/', 'ios/', 'e2e/', 'app.json', 'package.json')
# A change here needs a new Debug build before a suite can see it.
NATIVE = ('modules/', 'patches/', 'ios/', 'app.json', 'package.json')


def values(text, label):
    line = next((line for line in text.splitlines() if line.startswith(label + ':')), '')
    return re.findall(r'`([^`]+)`', line)


def feature_map():
    found = {}
    for path in sorted(FEATURES.glob('*.md')):
        text = path.read_text()
        # The README's lines cover the harness itself, which is no user feature.
        found['harness' if path.name == 'README.md' else path.stem] = dict(suites=values(text, 'Suites'), guards=values(text, 'Guards'))
    return found


def ipad_suites(suites):
    return [suite for suite in suites
            if (E2E/(suite + '.sh')).exists() and '# e2e device: ipad' in (E2E/(suite + '.sh')).read_text().splitlines()]


def every_suite():
    out = subprocess.run(['bash', str(E2E/'run.sh'), '--list'], cwd=REPO, capture_output=True, text=True, check=True).stdout
    return set(out.split())


def changed_files():
    def lines(*args):
        return subprocess.run(['git', *args], cwd=REPO, capture_output=True, text=True, check=True).stdout.splitlines()
    base = lines('merge-base', 'master', 'HEAD')[0]
    files = set(lines('diff', '--name-only', base))
    files |= set(lines('ls-files', '--others', '--exclude-standard'))
    return sorted(files)


def own_suites(path, suites):
    """The suites that a changed file under e2e/ is part of: its own name, or the scripts that run it."""
    name = pathlib.PurePath(path).name
    stem = name.split('.')[0]
    if stem in suites:
        return [stem]
    if 'jest:' + stem in suites:
        return ['jest:' + stem]
    if name.endswith('.ad'):
        return [p.stem for p in E2E.glob('*.sh') if name in p.read_text() and p.stem in suites]
    return []


def check(features):
    every = every_suite()
    named = {suite for feature in features.values() for suite in feature['suites']} - {'harness'}
    missing, unknown = sorted(every - named), sorted(named - every)
    for suite in missing:
        print('no feature file names suite %s' % suite)
    for suite in unknown:
        print('a feature file names %s, which bash e2e/run.sh --list does not list' % suite)
    for name, feature in features.items():
        if not feature['suites'] or not feature['guards']:
            print('%s.md has no Suites: or no Guards: line' % name)
    return 1 if missing or unknown else 0


def main(args):
    features = feature_map()
    if args == ['--check']:
        return check(features)
    paths = [path for path in args or changed_files() if path.startswith(COUNTED) and not path.endswith('.md')]
    if not paths:
        print('no changed file under %s: no suite to run' % ' '.join(COUNTED))
        return 0
    suites = every_suite()
    picked, own, unguarded = [], [], []
    for path in paths:
        hits = [name for name, feature in features.items()
                if any(fnmatch.fnmatch(path, glob) for glob in feature['guards'])]
        mine = own_suites(path, suites) if path.startswith('e2e/') else []
        own += [suite for suite in mine if suite not in own]
        if not hits and not mine:
            unguarded.append(path)
        picked += [name for name in hits if name not in picked]
    if own:
        print('%-18s %s' % ('changed suites', ' '.join(own)))
    for name in picked:
        if name == 'harness':
            print('%-18s every suite: run two short suites of different features; the full run on master runs the rest' % name)
        else:
            print('%-18s %s' % (name, ' '.join(features[name]['suites'])))
    ipad = ipad_suites(own + [suite for name in picked if name != 'harness' for suite in features[name]['suites']])
    if ipad:
        print('ipad: these suites run on the iPad simulator: ios-sim run ipad -- bash e2e/run.sh %s' % ' '.join(ipad))
    code = [path for path in paths if path.startswith('src/') and re.search(r'\.tsx?$', path)]
    if code:
        print('unit: pnpm exec jest --findRelatedTests %s' % ' '.join(code))
    native = [path for path in paths if path.startswith(NATIVE)]
    if native:
        print('native change (%s): build and install the Debug app before a suite: ios-sim run iphone -- bash scripts/build-app.sh' % ' '.join(native))
        if ipad:
            print('native change: and on the iPad before its suites: ios-sim run ipad -- bash scripts/build-app.sh')
    for path in unguarded:
        print('no feature guards %s' % path, file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
