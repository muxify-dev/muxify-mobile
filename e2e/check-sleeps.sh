#!/bin/bash
#
# Fails when a suite waits a fixed time where it should wait for a condition.
#
# A fixed wait is `sleep <n>` in an e2e/*.sh or e2e/lib/*.sh, or `wait <ms>` in an e2e/*.ad. It
# is allowed only to prove that something does NOT happen, with an `# absence:`
# comment on its line or the line above that says what must stay away. Use
# wait_until (e2e/wait.sh) or `agent-device wait <selector>` for the rest.
#
# It fails too when a suite defines its own `attach()`. A suite opens a Session
# with attach_session (e2e/lib/attach.sh), which returns only once the open has
# settled, and a copy of that flow would not wait for it.
#
# The suites had many fixed waits when this check came. e2e/sleeps-baseline.txt
# holds how many each file may still have, and it only goes down: a file over
# its number fails, and a file under it asks for the lower number.
#
# Usage:  bash e2e/check-sleeps.sh            check
#         bash e2e/check-sleeps.sh --update   write the current counts as the baseline

HERE=$(cd "$(dirname "$0")" && pwd)

python3 -I - "$HERE" "${1:-}" <<'PY'
import pathlib, re, sys

here, mode = pathlib.Path(sys.argv[1]), sys.argv[2]
baseline_file = here / 'sleeps-baseline.txt'
fixed = {'.sh': re.compile(r'(^|[\s;&|(])sleep\s+[0-9.]+'), '.ad': re.compile(r'^\s*wait\s+[0-9]+\s*$')}

# `wait_until <s> "<what>" test "$(read)" = x` runs read once, before the wait.
frozen = re.compile(r'wait_until\s+\S+\s+"[^"]*"\s+(test|\[)\s[^|]*\$\(')
frozen_waits = []
own_attach = re.compile(r'^attach\(\)')
own_attaches = []

counts = {}
# wait.sh and lib/agent-device.sh poll a condition against a deadline: their sleeps are the pause between two looks.
POLLERS = ('wait.sh', 'check-sleeps.sh', 'lib/agent-device.sh')
for path in sorted(here.glob('*.sh')) + sorted(here.glob('*.ad')) + sorted(here.glob('lib/*.sh')):
    name = path.relative_to(here).as_posix()
    if name in POLLERS:
        continue
    lines = path.read_text().splitlines()
    count = 0
    for i, line in enumerate(lines):
        code = line.split('#', 1)[0] if path.suffix == '.sh' else line
        if path.suffix == '.sh' and own_attach.match(line):
            own_attaches.append(f'{name}:{i + 1}')
        if path.suffix == '.sh' and frozen.search(code):
            frozen_waits.append(f'{name}:{i + 1}')
        if not fixed[path.suffix].search(code):
            continue
        if '# absence:' in line or (i > 0 and lines[i - 1].strip().startswith('# absence:')):
            continue
        count += 1
    if count:
        counts[name] = count

if mode == '--update':
    baseline_file.write_text(''.join(f'{name} {count}\n' for name, count in counts.items()))
    print(f'baseline: {sum(counts.values())} fixed waits in {len(counts)} files')
    sys.exit(0)

baseline = {}
if baseline_file.exists():
    for line in baseline_file.read_text().splitlines():
        name, count = line.split()
        baseline[name] = int(count)

failed = False
for where in frozen_waits:
    failed = True
    print(f'{where}: the shell runs each $(...) once, before wait_until starts, so every try sees that first value. Put the read in a function, e.g. keys_are() {{ [ "$(keys)" = "$1" ]; }}, and wait on it.')
for where in own_attaches:
    failed = True
    print(f'{where}: a suite does not define attach(). Call attach_session (e2e/lib/attach.sh), which waits for the open to settle.')
for name in sorted(set(counts) | set(baseline)):
    now, allowed = counts.get(name, 0), baseline.get(name, 0)
    if now > allowed:
        failed = True
        print(f'{name}: {now} fixed waits, {allowed} allowed. Wait for a condition (e2e/wait.sh), or mark a proof of absence with "# absence:".')
    elif now < allowed:
        failed = True
        print(f'{name}: {now} fixed waits, the baseline still allows {allowed}. Run: bash e2e/check-sleeps.sh --update')
print(f'{sum(counts.values())} fixed waits left in {len(counts)} files')
sys.exit(1 if failed else 0)
PY
