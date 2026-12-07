#!/bin/bash
#
# A full run of master: every e2e suite (e2e/run.sh), the iPhone suites on the
# iPhone simulator and the iPad suites on the iPad simulator, and the tailnet
# live test (pnpm test:tailnet), on the newest origin/master. A failure opens the GitHub
# issue "Full verify failed on master", or adds a comment to it when it is
# open. A pass closes it. A branch merges after a partial run of its own
# suites; this run finds what those runs cannot see: a break between two
# features, or one that shows only in an order of suites.
#
# It runs in a worktree of its own, so no checkout of yours changes. It runs
# one full run at a time: a start while a run is busy asks for one more run and
# exits, and the busy run then runs again on the newest master. So each merge
# is in a full run soon after it.
#
# Usage, from any checkout of this repository, as a background task (a run
# takes more than an hour):
#
#   bash scripts/full-run.sh
#
# A scheduled run starts a copy of this script from origin/master, so a
# checkout that is behind does not run an old one:
#
#   git show origin/master:scripts/full-run.sh >"$copy"
#   MUXIFY_FULL_RUN_REPO=<checkout> bash "$copy"
#
# It needs what a run of e2e/run.sh needs (the verify skill, "Launch"): the
# Debug app on the iPhone and iPad simulators, and the Host CLI. Metro on port 8081 must
# serve its worktree: when no Metro runs, it starts one and stops it at the end.
# When a Metro of another checkout holds the port, it does not run, and exits
# with 75. After a native change on master, it builds the Debug app again
# on each simulator before its suites (e2e/native_build.py, scripts/build-app.sh).
#
#   MUXIFY_FULL_RUN_REPO  the checkout whose origin it runs (default: the one
#                         that has this script)
#   MUXIFY_FULL_RUN_DIR   its lock, worktree and logs
#                         (default ~/.local/state/muxify-mobile/full-run)
#   MUXIFY_HOST_CLI_DIR   as in e2e/sandbox.sh; the default is the Host CLI of
#                         the desktop repo next to the checkout that starts it

set -uo pipefail

HERE=${MUXIFY_FULL_RUN_REPO:-$(cd "$(dirname "$0")/.." && pwd)}
STATE=${MUXIFY_FULL_RUN_DIR:-$HOME/.local/state/muxify-mobile/full-run}
TREE=$STATE/worktree
TITLE='Full verify failed on master'
export MUXIFY_HOST_CLI_DIR=${MUXIFY_HOST_CLI_DIR:-"$(cd "$HERE/.." && pwd)/muxify-shell/build/host-cli"}
mkdir -p "$STATE"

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
cleanup() {
  [ -z "$metro" ] || stop_tree "$metro"
  rm -rf "$STATE/lock"
}
trap cleanup EXIT

# The PID of the process that listens on port 8081, and its folder.
metro_pid() { lsof -nP -iTCP:8081 -sTCP:LISTEN -t 2>/dev/null | head -1; }
folder_of() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; }

prepare() {
  git -C "$HERE" fetch -q origin master || return 1
  [ -d "$TREE" ] || git -C "$HERE" worktree add -q --detach "$TREE" origin/master || return 1
  git -C "$TREE" checkout -q --detach origin/master && (cd "$TREE" && pnpm install --frozen-lockfile >/dev/null) || return 1
  local pid
  pid=$(metro_pid)
  if [ -n "$pid" ]; then
    [ "$(folder_of "$pid")" = "$TREE" ] && return 0
    echo "Metro on 8081 (pid $pid) serves $(folder_of "$pid"), not $TREE: the suites would test that code. Run again when the port is free."
    return 75
  fi
  (cd "$TREE" && exec npx expo start --port 8081 >"$STATE/metro.log" 2>&1) &
  metro=$!
  for _ in $(seq 120); do
    curl -s localhost:8081/status | grep -q packager-status:running && return 0
    sleep 1
  done
  echo "Metro did not start: $STATE/metro.log"
  return 1
}

# Opens the issue, or adds a comment to the open one, with what a reader needs
# to start: the commit, each simulator's run and its seed, the failed checks,
# and the commits since the last full run that passed. $STATE/devices has a
# line "<device> <build exit> <run>" for each simulator.
report_failure() {
  local commit=$1 tailnet=$2 body number since
  since=$(cat "$STATE/last-pass" 2>/dev/null)
  body=$(python3 -I - "$TREE" "$commit" "$tailnet" "$since" "$STATE" <<'EOF'
import json, pathlib, subprocess, sys
tree, commit, tailnet, since, state = sys.argv[1:]
lines = ['The full run on `%s` failed.' % commit[:12], '']
for row in pathlib.Path(state, 'devices').read_text().splitlines():
    device, build, run = row.split()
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
        lines += ['- %s `%s`' % (row['verdict'], row['suite']) for row in rows if row['verdict'] not in ('PASS', 'XFAIL')]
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
    gh issue comment "$number" --body "$body" >/dev/null && echo "Added the failure to issue #$number."
  else
    gh issue create --title "$TITLE" --body "$body" && echo "Opened the issue."
  fi
}

report_pass() {
  local commit=$1 number
  echo "$commit" >"$STATE/last-pass"
  number=$(gh issue list --state open --search "in:title \"$TITLE\"" --json number,title \
    --jq "map(select(.title == \"$TITLE\"))[0].number // empty")
  if [ -n "$number" ]; then
    gh issue close "$number" --comment "The full run on \`${commit:0:12}\` passed." >/dev/null && echo "Closed issue #$number."
  fi
}

status=0
while :; do
  rm -f "$STATE/again"
  prepare
  status=$?
  [ "$status" = 0 ] || exit "$status"
  commit=$(git -C "$TREE" rev-parse HEAD)
  echo "full run of master at ${commit:0:12}"
  : >"$STATE/devices"
  e2e=0
  for device in iphone ipad; do
    before=$(ls -1 "$TREE/build/e2e/runs" 2>/dev/null | sort | tail -1)
    (cd "$TREE" && env -u TMUX -u TMUX_PANE ios-sim run "$device" -- sh -c \
      'python3 -I e2e/native_build.py check "$SIMULATOR_UDID" || bash scripts/build-app.sh' >"$STATE/build-$device.log" 2>&1)
    build=$?
    if [ "$build" = 0 ]; then
      (cd "$TREE" && env -u TMUX -u TMUX_PANE ios-sim run "$device" -- bash e2e/run.sh) || e2e=1
    else
      echo "The build of the Debug app on the $device failed: $STATE/build-$device.log"
      e2e=1
    fi
    run=$(ls -1 "$TREE/build/e2e/runs" 2>/dev/null | sort | tail -1)
    [ "$run" != "$before" ] || run=none
    echo "$device $build $run" >>"$STATE/devices"
    ios-sim release "$device" >/dev/null 2>&1
  done
  (cd "$TREE" && pnpm test:tailnet)
  tailnet=$?
  if [ "$e2e" = 0 ] && [ "$tailnet" = 0 ]; then
    report_pass "$commit"
    status=0
  else
    report_failure "$commit" "$tailnet"
    status=1
  fi
  [ -e "$STATE/again" ] || break
  echo "A start came while this run was busy: one more run, on the newest master."
done
exit "$status"
