#!/bin/bash
#
# Runs the e2e suites one at a time on one simulator, and gives each a verdict:
#
#   PASS   it passed
#   FLAKY  it failed, then passed when it ran again: a timing or state bug to
#          fix, not noise. The run does not fail on it, but it reports it.
#   FAIL   it failed twice, or once in a run of named suites
#
# Only a run of every suite runs a failed suite again. A run of named suites is
# the loop of an edit: a second try there doubles the wait for a failure, and
# hides a flaky suite that the run is meant to catch.
#
# Between suites, it puts the simulator back to a known state: no agent-device
# session, no system alert, the app not running. A suite that fails half way
# leaves these behind, and without the reset every suite after it fails too.
#
# Each run keeps its evidence in build/e2e/runs/<run>/: the output of each
# attempt, and for each failure a screenshot, the accessibility tree and the
# app's logs, which the app replaces after 5 launches. summary.txt and
# results.json list the verdicts.
#
# A suite is an e2e/*.sh that runs itself in e2e/sandbox.sh, an e2e/*.test.ts
# with no e2e/*.sh of the same name (that one runs it), and `ad-bundle`, the
# .ad replays of `pnpm e2e`.
#
# Usage, from the repo, with a booted simulator:
#
#   ios-sim run iphone -- bash e2e/run.sh                 # every suite
#   ios-sim run iphone -- bash e2e/run.sh header go-to    # these suites
#   ios-sim run iphone -- bash e2e/run.sh --failed        # the FAIL and FLAKY suites of the last run
#   bash e2e/run.sh --list
#
# The simulator is SIMULATOR_UDID (which `ios-sim run` sets) or
# MUXIFY_E2E_DEVICE. MUXIFY_E2E_TIME_SCALE (default 1) multiplies the time a
# suite may take and every e2e/wait.sh deadline: set it to 2 or 3 on a slow or
# loaded Mac. See e2e/README.md for the rules a suite follows.

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
APP=dev.muxify.app

suites() {
  for file in "$HERE"/*.sh; do
    grep -q '^\[ -n "${MUXIFY_E2E_ROOT:-}" \] || exec bash' "$file" && basename "$file" .sh
  done
  for file in "$HERE"/*.test.ts; do
    name=$(basename "$file" .test.ts)
    [ -e "$HERE/$name.sh" ] || echo "jest:$name"
  done
  echo ad-bundle
}

if [ "${1:-}" = --list ]; then suites; exit 0; fi

# The suites that did not PASS in the newest run that finished.
last_failed() {
  local results
  results=$(ls -1d "$REPO"/build/e2e/runs/*/results.json 2>/dev/null | sort | tail -1)
  [ -n "$results" ] || { echo "run.sh: no finished run in build/e2e/runs" >&2; exit 2; }
  python3 -I -c 'import json, sys
print("\n".join(r["suite"] for r in json.load(open(sys.argv[1])) if r["verdict"] != "PASS"))' "$results"
}
if [ "${1:-}" = --failed ]; then
  set -- $(last_failed)
  [ $# -gt 0 ] || { echo "run.sh: every suite of the last run passed"; exit 0; }
fi

DEVICE=${SIMULATOR_UDID:-${MUXIFY_E2E_DEVICE:-}}
[ -n "$DEVICE" ] || { echo "run.sh: no simulator; run it as: ios-sim run iphone -- bash e2e/run.sh"; exit 2; }
export MUXIFY_E2E_DEVICE=$DEVICE
# agent-device reads each of its flags from AGENT_DEVICE_<FLAG>: every command
# a suite runs goes to this simulator, also when another one is booted.
export AGENT_DEVICE_UDID=$DEVICE
export MUXIFY_E2E_TIME_SCALE=${MUXIFY_E2E_TIME_SCALE:-1}
# Every tmux of this run is a throwaway server under the run's folder; see AGENTS.md.
unset TMUX TMUX_PANE

RUN_ID=$(date -u +%Y%m%dT%H%M%SZ)
RUN_DIR="$REPO/build/e2e/runs/$RUN_ID"
mkdir -p "$RUN_DIR"
# Short, because a tmux socket path must stay under 104 bytes.
TMUX_TMPDIR=$(mktemp -d /tmp/muxify-e2e-run.XXXXXX) || exit 1
export TMUX_TMPDIR
SUITE_TIMEOUT=$(( 1500 * MUXIFY_E2E_TIME_SCALE ))

selected=("$@")
retry=$([ $# -gt 0 ] && echo no || echo yes)
[ $# -gt 0 ] || while read -r suite; do selected+=("$suite"); done < <(suites)

# The simulator as a suite expects to find it.
reset_simulator() {
  # Every agent-device session on this simulator, this repo's or one that
  # another workspace left: `ios-sim run` gave the simulator to this run, and
  # any session still on it makes each `open` fail with DEVICE_IN_USE.
  { agent-device session list --json 2>/dev/null
    agent-device device status --platform ios --udid "$DEVICE" --json 2>/dev/null
  } | python3 -I -c '
import json, sys
for document in sys.stdin.read().replace("}\n{", "}\0{").split("\0"):
    if not document.strip():
        continue
    data = json.loads(document).get("data") or {}
    for session in data.get("sessions", []):
        print(session.get("address") or session.get("name", ""))
    for claim in data.get("claims", []):
        print((claim.get("owner") or {}).get("session", ""))' | sort -u |
    while read -r session; do
      [ -n "$session" ] && agent-device close --session "$session" >/dev/null 2>&1
    done
  # A system alert outlives the app: "Open in “muxify”?" after a link, for one.
  if agent-device open "$APP" --platform ios >/dev/null 2>&1; then
    agent-device alert dismiss >/dev/null 2>&1
    agent-device close >/dev/null 2>&1
  fi
  xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1
}

# The app's logs of a failure. The screen and its tree come from
# e2e/sandbox.sh, which takes them before it stops the app.
keep_evidence() {  # $1 = folder
  mkdir -p "$1"
  logs="$(xcrun simctl get_app_container "$DEVICE" "$APP" data 2>/dev/null)/Documents/muxify-logs"
  [ -d "$logs" ] && cp -R "$logs" "$1/app-logs"
}

attempt() {  # $1 = suite, $2 = log file
  case "$1" in
    jest:*) cmd=(pnpm exec jest --testPathIgnorePatterns /node_modules/ --runTestsByPath "e2e/${1#jest:}.test.ts") ;;
    ad-bundle) cmd=(pnpm --silent e2e) ;;
    *) cmd=(bash "e2e/$1.sh") ;;
  esac
  (cd "$REPO" && MUXIFY_E2E_EVIDENCE="${2%.log}.failure" timeout "$SUITE_TIMEOUT" "${cmd[@]}") >"$2" 2>&1
}

failed=0
results=()
echo "run $RUN_ID: ${#selected[@]} suite(s), evidence in ${RUN_DIR#"$REPO"/}"
for suite in "${selected[@]}"; do
  name=${suite//:/-}
  start=$(date +%s)
  reset_simulator
  if attempt "$suite" "$RUN_DIR/$name.log"; then
    verdict=PASS
  else
    keep_evidence "$RUN_DIR/$name.failure"
    verdict=FAIL
    if [ "$retry" = yes ]; then
      reset_simulator
      if attempt "$suite" "$RUN_DIR/$name.rerun.log"; then
        verdict=FLAKY
      else
        keep_evidence "$RUN_DIR/$name.rerun.failure"
      fi
    fi
  fi
  [ "$verdict" = FAIL ] && failed=1
  seconds=$(( $(date +%s) - start ))
  printf '%-7s %-26s %5ss\n' "$verdict" "$suite" "$seconds" | tee -a "$RUN_DIR/summary.txt"
  results+=("$suite $verdict $seconds")
done
reset_simulator

printf '%s\n' "${results[@]}" | python3 -I -c '
import json, sys
print(json.dumps([dict(zip(("suite", "verdict", "seconds"), line.split())) for line in sys.stdin], indent=1))' >"$RUN_DIR/results.json"

# Stop the tmux servers a suite left in this run's folder, and only those.
for socket in "$TMUX_TMPDIR"/tmux-*/*; do
  [ -S "$socket" ] && tmux -S "$socket" kill-server 2>/dev/null
done
rm -rf "$TMUX_TMPDIR"

grep -q '^FLAKY' "$RUN_DIR/summary.txt" && echo "FLAKY suites passed only on a second try: each is a bug to fix (e2e/README.md)."
[ "$failed" = 1 ] && echo "Run the failed suites again: ios-sim run iphone -- bash e2e/run.sh --failed"
exit $failed
