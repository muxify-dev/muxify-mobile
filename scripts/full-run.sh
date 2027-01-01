#!/bin/bash
#
# A full run of master: every e2e suite (e2e/run.sh), the iPhone suites on the
# iPhone simulator and the iPad suites on the iPad simulator, the jest: suites
# with no simulator, beside them, and the tailnet
# live test (pnpm test:tailnet), on the newest origin/master. A failed suite opens the
# GitHub issue "Full verify failed on master", or adds a comment to it when it is
# open. A pass closes it. A TOOL suite (agent-device failed, not the app or the suite) is not a failure of the run
# either: the run prints the count of TOOL failures for each suite (scripts/flaky_issues.py tool), and the failure
# issue lists the TOOL suites of a run that fails for another reason. A FLAKY suite never fails the run: it goes to its own
# issue, "Flaky: <suite>", which scripts/flaky_issues.py keeps (one issue for each
# flaky suite; its docstring has the whole contract). Whether the run failed comes
# from the verdicts in the results.json of each run, not from the exit status of
# e2e/run.sh, which also fails on a FLAKY suite that no known-flake record excuses.
# A branch merges after a partial run of its own
# suites; this run finds what those runs cannot see: a break between two
# features, or one that shows only in an order of suites.
#
# It runs in a worktree of its own, so no checkout of yours changes. It runs
# one full run at a time: a start while a run is busy asks for one more run and
# exits, and the busy run then runs again on the newest master. So each merge
# is in a full run soon after it.
#
# Start it by hand, from any checkout of this repository, as a background task
# (a run takes more than an hour):
#
#   make full-run
#
# `make full-run-status` says how old the last full run is.
#
# Self-update: it fetches origin/master, and when master's copy of this script
# differs from the running copy, it runs master's copy instead, once. So a
# checkout that is behind does not run an old script. MUXIFY_FULL_RUN_UPDATED
# guards against a loop.
#
# At the end of every run that started suites, it writes last-run.json in its
# state folder: the time, the master commit, passed or failed, and the run id.
# `make full-run-status` reads it.
#
# It shows its result to everybody as the commit status "good-to-ship" (scripts/good_to_ship.py): pending while it
# runs, success after a pass, failure with a link to the issue. When a run on another computer has the claim, this one
# exits with 75. A limited or a dry run writes no status, and a run that cannot reach GitHub goes on without it.
#
# The jest: suites need no simulator, so they run outside `scripts/ios-sim`, one after
# the other, while the device suites run on the simulators. They start when the
# worktree is ready, so the simulator is free sooner. Their results reach the
# issue as one more run, "jest". They do not run in parallel with each other,
# so that the time of a device suite stays a fair verdict.
#
# It needs what a run of e2e/run.sh needs (docs/verify.md, "Launch"): the
# Debug app on the iPhone and iPad simulators, and the Host CLI. Metro on port 8081 must
# serve its worktree: when no Metro runs, it starts one and stops it at the end.
# The run always uses port 8081. When a Metro of another checkout holds the port, the run waits for it
# to stop, and it waits for the lease of each simulator (`scripts/ios-sim`), because
# an agent is at work. It logs each wait. After MUXIFY_FULL_RUN_WAIT seconds
# (default 12600) it gives up and exits with 75: no full run now. After a native change on master, it builds the Debug app again
# on each simulator before its suites (e2e/native_build.py, scripts/build-app.sh).
#
# The Host CLI must be as new as the one on cli-latest when the run starts. From then on the app installs it from
# MUXIFY_HOST_CLI_DIR, not from cli-latest, so a release that comes during the run does not change what the suites test.
#
#   MUXIFY_FULL_RUN_REPO  the checkout whose origin it runs (default: the one
#                         that has this script)
#   MUXIFY_FULL_RUN_DIR   its lock, worktree and logs
#                         (default ~/.local/state/muxify-mobile/full-run)
#   MUXIFY_HOST_CLI_DIR   as in e2e/sandbox.sh; the default is the Host CLI of
#                         the desktop repo next to the checkout that starts it
#   MUXIFY_FULL_RUN_WAIT  seconds that each wait (Metro port, simulator lease)
#                         lasts at most (default 12600)
#   MUXIFY_FULL_RUN_POLL  seconds between two looks at a wait (default 120)
#
# To try the script on a small part, limit it. A limited run also reports to
# the issue, so stub `gh` when you try it:
#
#   MUXIFY_FULL_RUN_DRY_RUN=1 print each gh command that writes, and run none (gh reads still run)
#   MUXIFY_FULL_RUN_GH_REPO   the repository for gh (default: the one of the current folder)
#   MUXIFY_FULL_RUN_DEVICES   the simulators to run (default "iphone ipad")
#   MUXIFY_FULL_RUN_SUITES    the suites to run (default: every suite). The
#                             jest: ones run in the jest group, the others
#                             on each simulator.
#   MUXIFY_FULL_RUN_TAILNET   0: do not run the tailnet test (default 1)
#
# A limited run (SUITES, DEVICES or SUITE= set) closes no flaky issue of a suite that is gone.

set -uo pipefail

# The Metro lookup (lsof) needs /usr/sbin, which launchd's PATH lacks.
export PATH="$PATH:/usr/sbin:/sbin"
HERE=${MUXIFY_FULL_RUN_REPO:-$(cd "$(dirname "$0")/.." && pwd)}
# It runs on the iPhone and the iPad, so it cannot use the one simulator that a caller reserved.
unset SIMULATOR_UDID
STATE=${MUXIFY_FULL_RUN_DIR:-$HOME/.local/state/muxify-mobile/full-run}
TREE=$STATE/worktree
TITLE='Full verify failed on master'
export MUXIFY_HOST_CLI_DIR=${MUXIFY_HOST_CLI_DIR:-"$(cd "$HERE/.." && pwd)/muxify-shell/build/host-cli"}
WAIT=${MUXIFY_FULL_RUN_WAIT:-12600}
POLL=${MUXIFY_FULL_RUN_POLL:-120}
DEVICES=${MUXIFY_FULL_RUN_DEVICES:-"iphone ipad"}
mkdir -p "$STATE"

# Runs master's copy of this script when it differs from this one. The copy has
# a name of its own, from its blob id, and is never written twice: bash reads a
# script while it runs, so a rewrite would break a run that uses it.
self_update() {
  local blob copy
  [ -z "${MUXIFY_FULL_RUN_UPDATED:-}" ] || return 0
  git -C "$HERE" fetch -q origin master || return 0
  blob=$(git -C "$HERE" rev-parse -q --verify origin/master:scripts/full-run.sh) || return 0
  [ "$blob" != "$(git hash-object "$0")" ] || return 0
  mkdir -p "$STATE/self"
  copy=$STATE/self/full-run-$blob.sh
  [ -e "$copy" ] || git -C "$HERE" cat-file blob "$blob" >"$copy" || return 0
  echo "origin/master has another scripts/full-run.sh: this run uses master's copy."
  MUXIFY_FULL_RUN_REPO=$HERE MUXIFY_FULL_RUN_UPDATED=1 exec bash "$copy"
}
self_update

# The lock is a folder: mkdir makes it, or fails when it is there, in one step.
# A lock whose process is gone is from a run that a crash stopped.
if ! mkdir "$STATE/lock" 2>/dev/null; then
  holder=$(cat "$STATE/lock/pid" 2>/dev/null)
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    touch "$STATE/again"
    echo "A full run is busy (pid $holder). It runs again on the newest master when it ends."
    exit 0
  fi
  rm -rf "$STATE/lock"
  mkdir "$STATE/lock" || exit 1
fi
echo $$ >"$STATE/lock/pid"
metro=
# npx starts node, which starts workers: stop the children before the parent.
stop_tree() {
  local child
  for child in $(pgrep -P "$1"); do stop_tree "$child"; done
  kill "$1" 2>/dev/null
}
claimed=
heartbeat=
cleanup() {
  [ -z "$metro" ] || stop_tree "$metro"
  end_claim release
  rm -rf "$STATE/lock"
}
trap cleanup EXIT

# The PID of the process that listens on port 8081, and its folder.
metro_pid() { lsof -nP -iTCP:8081 -sTCP:LISTEN -t 2>/dev/null | head -1; }
folder_of() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; }

# The run that a log of e2e/run.sh names on its first line, or none.
run_of() { sed -n 's/^run \([^:]*\):.*/\1/p' "$1" 2>/dev/null | head -1 | grep . || echo none; }

say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

# Returns when port 8081 is free or its Metro serves the worktree; 75 after
# WAIT seconds. An agent's Metro stops when the agent ends its work.
wait_for_port() {
  local pid deadline=$((SECONDS + WAIT))
  while :; do
    pid=$(metro_pid)
    if [ -z "$pid" ] || [ "$(folder_of "$pid")" = "$TREE" ]; then return 0; fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      say "Metro on 8081 (pid $pid) still serves $(folder_of "$pid") after ${WAIT}s: no full run now."
      return 75
    fi
    say "Metro on 8081 (pid $pid) serves $(folder_of "$pid"), not $TREE: wait ${POLL}s."
    sleep "$POLL"
  done
}

# Returns when this run holds the lease of the simulator; 75 after WAIT
# seconds. `scripts/ios-sim` itself gives up after 1 hour, so it is tried again.
wait_for_simulator() {
  local deadline=$((SECONDS + WAIT))
  until env -u TMUX -u TMUX_PANE "$TREE/scripts/ios-sim" run "$1" -- true >/dev/null 2>&1; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      say "The $1 simulator is still held by another agent after ${WAIT}s."
      return 75
    fi
    say "The $1 simulator is held by another agent: wait ${POLL}s."
    sleep "$POLL"
  done
}

prepare() {
  wait_for_port || return $?
  git -C "$HERE" fetch -q origin master || return 1
  git -C "$HERE" worktree prune
  [ -d "$TREE" ] || git -C "$HERE" worktree add -q --detach "$TREE" origin/master || return 1
  git -C "$TREE" checkout -q --detach origin/master && (cd "$TREE" && pnpm install --frozen-lockfile >/dev/null) || return 1
  env -u EXPO_PUBLIC_MUXIFY_CLI_BASE_URL python3 -I "$TREE/e2e/host_cli.py" check "$MUXIFY_HOST_CLI_DIR" --published || return 1
  # Another Metro can have started while the worktree was prepared.
  wait_for_port || return $?
  [ -z "$(metro_pid)" ] || return 0
  # The app gets this address from Metro, and e2e/host_cli.py from the environment of the suites.
  export EXPO_PUBLIC_MUXIFY_CLI_BASE_URL="file://$MUXIFY_HOST_CLI_DIR/"
  (cd "$TREE" && exec npx expo start --port 8081 >"$STATE/metro.log" 2>&1) &
  metro=$!
  for _ in $(seq 120); do
    curl -s localhost:8081/status | grep -q packager-status:running && return 0
    sleep 1
  done
  echo "Metro did not start: $STATE/metro.log"
  return 1
}

good_to_ship() { (cd "$TREE" && python3 -I scripts/good_to_ship.py "$@"); }

# Takes the claim on the commit and keeps it while this script lives: a claim ends an hour after its last renewal,
# and a run can wait longer than that for a simulator. 75 when another run has the claim.
take_claim() {
  local result
  [ -z "${MUXIFY_FULL_RUN_SUITES:-}${MUXIFY_FULL_RUN_DEVICES:-}${SUITE:-}${MUXIFY_FULL_RUN_DRY_RUN:-}" ] || return 0
  [ "${MUXIFY_FULL_RUN_TAILNET:-1}" != 0 ] || return 0
  good_to_ship claim
  result=$?
  [ "$result" != 3 ] || return 75
  [ "$result" = 0 ] || { say "No claim, so this run writes no good-to-ship status."; return 0; }
  claimed=$1
  (while sleep 1200 && kill -0 $$ 2>/dev/null; do good_to_ship claim >/dev/null; done) &
  heartbeat=$!
}

# good, release, or red <issue>: ends the claim, when this run has one.
end_claim() {
  [ -n "$claimed" ] || return 0
  stop_tree "$heartbeat"
  good_to_ship "$1" "$claimed" "${@:2}" || say "The good-to-ship status of ${claimed:0:12} is not written."
  claimed=
}

# gh, except that MUXIFY_FULL_RUN_DRY_RUN=1 prints a command that writes and runs none.
gh_write() {
  if [ "${MUXIFY_FULL_RUN_DRY_RUN:-}" = 1 ]; then
    printf 'would run: gh'; printf ' %q' "$@"; printf '\n'
  else
    gh "$@"
  fi
}

# Opens the issue, or adds a comment to the open one, with what a reader needs
# to start: the commit, each simulator's run (and the jest group's) and its seed, the failed checks,
# and the commits since the last full run that passed. $STATE/devices has a
# line "<device> <build exit> <run>" for each simulator. Sets $issue to the number of the issue.
report_failure() {
  local commit=$1 tailnet=$2 body number since url
  since=$(cat "$STATE/last-pass" 2>/dev/null)
  body=$(python3 -I - "$TREE" "$commit" "$tailnet" "$since" "$STATE" <<'EOF'
import json, pathlib, subprocess, sys
tree, commit, tailnet, since, state = sys.argv[1:]
lines = ['The full run on `%s` failed.' % commit[:12], '']
for row in pathlib.Path(state, 'devices').read_text().splitlines():
    device, build, run = row.split()
    if build == 'lease':
        lines.append('- FAIL the %s simulator was held by another agent until the deadline, so no %s suite ran'
                     % (device, device))
        continue
    if build != '0':
        lines.append('- FAIL the build of the Debug app on the %s (exit %s), so no %s suite ran: `%s/build-%s.log`'
                     % (device, build, device, state, device))
        continue
    folder = pathlib.Path(tree, 'build/e2e/runs', run)
    try:
        rows = json.loads((folder/'results.json').read_text())
        seed = (folder/'seed').read_text().strip() if (folder/'seed').exists() else '?'
        lines.append('The %s run `%s`, seed %s, evidence in `build/e2e/runs/%s/` of the full-run worktree.'
                     % (device, run, seed, run))
        lines += ['- %s `%s`%s' % (row['verdict'], row['suite'], ', no second try: %s' % row['cause'] if row.get('cause') else '')
                  for row in rows if row['verdict'] not in ('PASS', 'XFAIL', 'FLAKY')]
    except (OSError, ValueError):
        lines.append('The %s e2e run `%s` wrote no results.json.' % (device, run))
if tailnet != '0':
    lines.append('- FAIL `pnpm test:tailnet` (exit %s)' % tailnet)
if since:
    log = subprocess.run(['git', '-C', tree, 'log', '--oneline', '%s..%s' % (since, commit)], capture_output=True,
                         text=True).stdout.strip()
    lines += ['', 'Commits since the last pass (`%s`):' % since[:12], '', '```', log or '(none)', '```']
print('\n'.join(lines))
EOF
)
  number=$(gh issue list --state open --search "in:title \"$TITLE\"" --json number,title \
    --jq "map(select(.title == \"$TITLE\"))[0].number // empty")
  if [ -n "$number" ]; then
    gh_write issue comment "$number" --body "$body" >/dev/null && echo "Added the failure to issue #$number."
    issue=$number
  else
    url=$(gh_write issue create --title "$TITLE" --body "$body") && echo "Opened the issue."
    echo "$url"
    issue=${url##*/}
  fi
}

# $1 the commit, $2 passed or failed, $3 the runs of $STATE/devices. The record that `make full-run-status` reads.
write_record() {
  python3 -I - "$STATE/last-run.json" "$1" "$2" "$STATE/devices" <<'EOF2'
import json, sys, time
path, commit, verdict, devices = sys.argv[1:]
runs = ' '.join('%s:%s' % tuple(row.split()[::2]) for row in open(devices).read().splitlines())
record = dict(time=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), commit=commit, passed=verdict == 'passed',
              run=runs or 'none')
open(path, 'w').write(json.dumps(record, indent=2) + '\n')
EOF2
}

report_pass() {
  local commit=$1 number
  echo "$commit" >"$STATE/last-pass"
  number=$(gh issue list --state open --search "in:title \"$TITLE\"" --json number,title \
    --jq "map(select(.title == \"$TITLE\"))[0].number // empty")
  if [ -n "$number" ]; then
    gh_write issue close "$number" --comment "The full run on \`${commit:0:12}\` passed." >/dev/null && echo "Closed issue #$number."
  fi
}

# One issue for each FLAKY suite, and the close of the issue of a suite that master no longer has. A limited run
# closes none.
report_flaky() {
  local unlimited=--unlimited
  { [ -z "${MUXIFY_FULL_RUN_SUITES:-}" ] && [ -z "${MUXIFY_FULL_RUN_DEVICES:-}" ] && [ -z "${SUITE:-}" ]; } || unlimited=
  python3 -I "$TREE/scripts/flaky_issues.py" report "$STATE" "$TREE" --commit "$1" $unlimited \
    || echo "scripts/flaky_issues.py failed: the flaky issues are not up to date."
}

status=0
while :; do
  rm -f "$STATE/again"
  prepare
  status=$?
  [ "$status" = 0 ] || exit "$status"
  commit=$(git -C "$TREE" rev-parse HEAD)
  take_claim "$commit" || exit $?
  echo "full run of master at ${commit:0:12}"
  : >"$STATE/devices"
  ran=0
  # The suites to run: the jest: ones outside the lease, the others on each simulator.
  jest_suites=() device_suites=()
  limited=no
  for suite in ${MUXIFY_FULL_RUN_SUITES:-}; do
    limited=yes
    case "$suite" in jest:*) jest_suites+=("$suite") ;; *) device_suites+=("$suite") ;; esac
  done
  if [ "$limited" = no ]; then
    jest_suites=($(cd "$TREE" && bash e2e/run.sh --list | grep '^jest:'))
    device_suites=(--no-jest)
  fi
  jest_pid=
  if [ "${#jest_suites[@]}" -gt 0 ]; then
    (cd "$TREE" && env -u TMUX -u TMUX_PANE bash e2e/run.sh "${jest_suites[@]}") >"$STATE/jest.log" 2>&1 &
    jest_pid=$!
    echo "The jest group runs outside the simulator lease: ${jest_suites[*]}"
  fi
  # A limit of jest: suites only leaves no device suite: no simulator is needed.
  devices=$DEVICES
  if [ "${#device_suites[@]}" = 0 ]; then devices=; ran=1; fi
  for device in $devices; do
    if ! wait_for_simulator "$device"; then
      echo "$device lease none" >>"$STATE/devices"
      continue
    fi
    ran=$((ran + 1))
    (cd "$TREE" && env -u TMUX -u TMUX_PANE "$TREE/scripts/ios-sim" run "$device" -- sh -c \
      'python3 -I e2e/native_build.py check "$SIMULATOR_UDID" || bash scripts/build-app.sh' >"$STATE/build-$device.log" 2>&1)
    build=$?
    if [ "$build" = 0 ]; then
      (cd "$TREE" && env -u TMUX -u TMUX_PANE "$TREE/scripts/ios-sim" run "$device" -- bash e2e/run.sh "${device_suites[@]}" 2>&1 | tee "$STATE/e2e-$device.log"
        exit "${PIPESTATUS[0]}")
    else
      echo "The build of the Debug app on the $device failed: $STATE/build-$device.log"
    fi
    run=$(run_of "$STATE/e2e-$device.log")
    echo "$device $build $run" >>"$STATE/devices"
    "$TREE/scripts/ios-sim" release "$device" >/dev/null 2>&1
  done
  if [ -n "$jest_pid" ]; then
    wait "$jest_pid"
    echo "--- the jest group (outside the lease):"
    cat "$STATE/jest.log"
    echo "jest 0 $(run_of "$STATE/jest.log")" >>"$STATE/devices"
  fi
  if [ "$ran" = 0 ]; then
    echo "No simulator was free: no full run now."
    status=75
    break
  fi
  tailnet=0
  if [ "${MUXIFY_FULL_RUN_TAILNET:-1}" != 0 ]; then
    (cd "$TREE" && pnpm test:tailnet)
    tailnet=$?
  fi
  # A FLAKY suite makes e2e/run.sh fail, and it is not a failure of the run: the verdicts of the runs decide.
  if [ "$tailnet" = 0 ] && [ "$(python3 -I "$TREE/scripts/flaky_issues.py" verdict "$STATE" "$TREE")" = pass ]; then
    write_record "$commit" passed
    report_pass "$commit"
    end_claim good
    status=0
  else
    write_record "$commit" failed
    issue=
    report_failure "$commit" "$tailnet"
    if [ -n "$issue" ]; then end_claim red "$issue"; else end_claim release; fi
    status=1
  fi
  report_flaky "$commit"
  python3 -I "$TREE/scripts/flaky_issues.py" tool "$STATE" "$TREE" \
    || echo "scripts/flaky_issues.py failed: the TOOL counts are not up to date."
  [ -e "$STATE/again" ] || break
  echo "A start came while this run was busy: one more run, on the newest master."
done
exit "$status"
