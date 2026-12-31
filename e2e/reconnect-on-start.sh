#!/bin/bash
# e2e: journey:place
# e2e proves: `src/domain/reconnect.ts` `src/domain/outage.ts` `src/hooks/use-outage.ts` `src/app/index.tsx` `src/storage/store.ts` `src/storage/records.ts` `src/domain/cover.ts` `src/components/notice-layer.tsx` `src/components/connection-screen.tsx` `src/components/unavailable-view.tsx`
#
# Runs the Reconnect on start suites against a sandboxed Muxify on this Mac,
# the dev Host (see e2e/sandbox.sh), in a Session named e2e-reconnect. The
# app's settings file gets the switch for each suite.
#
#   bash e2e/reconnect-on-start.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail
. "$(dirname "$0")/slow-launch.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
DOCUMENTS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents"
SETTINGS="$DOCUMENTS/muxify-settings.json"
RECORDS="$DOCUMENTS/muxify-records.json"
SESSION=e2e-reconnect
# For slow-launch.sh.
ROOT=$MUXIFY_E2E_ROOT
DATA=$DOCUMENTS
MUXIFY_E2E_SLOW_LINK_SECONDS=0

fail() { echo "FAIL: $1"; exit 1; }
driver="$ROOT/replay"
cleanup() {
  touch "$ROOT/home-ready"
  if [ -n "${sampler:-}" ]; then wait "$sampler" 2>/dev/null || true; fi
  if [ -d "$driver" ]; then
    agent-device daemon stop --state-dir "$driver" >/dev/null 2>&1
  fi
  [ -z "$RELAY" ] || kill "$RELAY" 2>/dev/null
}
trap cleanup EXIT

tmux new-session -d -s "$SESSION" || exit 1

# Sets one key of a JSON file in the app's Documents.
set_key() {
  xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
  python3 - "$1" "$2" "$3" <<'PY'
import json, sys
path, key, value = sys.argv[1:]
data = json.load(open(path))
data[key] = json.loads(value)
json.dump(data, open(path, "w"), indent=2)
PY
}

set_key "$SETTINGS" reconnectOnStart true
agent-device test ./e2e/reconnect-on-start.ad "${device[@]}" || exit 1

# A slow Last Place must leave Home usable. A late reply cannot navigate.
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/reconnect.failure}
shots=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$shots" || exit 1
if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then
  slow_link
  hold_link
else
  link_fault prepare connection.slow '{"waitMs":6000}' || fail "cannot delay the Host"
fi
# The accessibility driver can take longer to launch than the M stays on screen.
sample_launch() {
  local start frame=0
  start=$(now_ms)
  until [ -e "$ROOT/home-ready" ] || (( $(now_ms) - start > 24000 )); do
    frame=$((frame + 1))
    xcrun simctl io "$MUXIFY_E2E_DEVICE" screenshot "$ROOT/mark-$frame.png" 2>/dev/null || return 1
  done
}
sample_launch &
sampler=$!
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null || fail "the app did not start again"
agent-device wait 'label="Home view"' 30000 >/dev/null || fail "Home did not open on a slow link"
agent-device wait absent 'id="connection-screen"' 3000 >/dev/null || fail "the launch M stayed over Home"
agent-device wait 'label="Session e2e-reconnect" role=button' 8000 >/dev/null || fail "no saved Session"
touch "$ROOT/home-ready"
wait "$sampler" || fail "could not capture the launch"
home_picture() {
  agent-device snapshot --json >"$shots/$1.json" || fail "no tree for $1"
  xcrun simctl io "$MUXIFY_E2E_DEVICE" screenshot "$shots/$1.png" || fail "no picture for $1"
}
opening_row() {
  agent-device snapshot --json | python3 -c '
import json, sys
nodes = json.load(sys.stdin)["data"]["nodes"]
row = next(n for n in nodes if n.get("label") == "Session e2e-reconnect")
print(row.get("value"))
sys.exit((row.get("value") == "Opening…") != (sys.argv[1] == "yes"))' "$1"
}
wait_until 4 "Opening… on the saved Session" opening_row yes || fail "no opening row"
home_picture opening
if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then
  release_link
else
  link_fault_wait on connection.slow || fail "no slow connection"
  link_fault off connection.slow || fail "could not restore the Host"
fi
agent-device wait stable 2000 12000 >/dev/null || fail "the restored link did not settle"
agent-device is visible 'label="Home view"' >/dev/null || fail "the late answer took Home away"
agent-device wait 'label="Session e2e-reconnect" role=button' 15000 >/dev/null || fail "Session did not return"
wait_until 12 "the end of Opening…" opening_row no || fail "still opening"
home_picture restored
cat e2e/lib/Screen.swift e2e/lib/Launch.swift | swift - "$shots" "$ROOT" || fail "launch pictures differ"
agent-device press 'label="Session e2e-reconnect" role=button' >/dev/null || fail "the saved Session did not take a tap"
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "the cold start did not attach"
agent-device is text 'id="attached-session"' "$SESSION" >/dev/null || fail "the cold start is not on $SESSION"
# The Connection Screen leaves the tree when its pop ends, a moment after the Session shows.
agent-device wait absent 'id="connection-screen"' 5000 >/dev/null || fail "the Connection Screen stays over the Session"
agent-device close >/dev/null 2>&1

# Jest proves the rest, with the whole app: a cold start with the switch off
# opens Home (src/navigation/reconnect-off-journey.test.tsx), a Last Place
# that the Host lacks stops at the failure, and Choose a Session reads the
# Sessions again (src/navigation/reconnect-failed-journey.test.tsx), or opens
# Add a Session when the Last Place's Topic is Empty
# (src/navigation/choose-session-empty-topic-journey.test.tsx), and Go Home
# goes to the Host's section on Home (src/navigation/reconnect-go-home-journey.test.tsx).
# Disconnect clearing the Last Place is e2e/header.sh.
host=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["lastPlace"]["hostId"])' "$RECORDS")

# A Session that ends on the Host while it is on screen.
tmux new-session -d -s "$SESSION-ends" || exit 1
set_key "$RECORDS" lastPlace "{\"hostId\": \"$host\", \"session\": \"$SESSION-ends\", \"topicId\": null}"
# The two replays share the open app. Separate test runs would relaunch it after the Session ended.
agent-device replay --state-dir "$driver" --session reconnect ./e2e/session-ends-open.ad "${device[@]}" || exit 1
reconnect_driver() {
  agent-device "$@" --state-dir "$driver" --session reconnect "${device[@]}"
}
capture_session() {
  reconnect_driver wait stable 500 8000 >/dev/null || fail "Session did not settle"
  reconnect_driver snapshot --json >"$shots/$1.json" || fail "no tree for $1"
  xcrun simctl io "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:?}}" screenshot "$shots/$1.png" || fail "no picture for $1"
}
tmux send-keys -t "$SESSION-ends" 'for n in {1..100}; do printf "\033[38;2;0;255;255mkept row %03d\033[0m\n" "$n"; done' Enter || fail "could not draw the rows"
capture_session live
tmux kill-session -t "$SESSION-ends" || exit 1
reconnect_driver wait 'id="choose-session"' 15000 || fail "no choice after Session ended"
capture_session ended
cat e2e/lib/Screen.swift e2e/lib/Ended.swift | swift - "$shots" || fail "ended Session changed the Pane"
agent-device replay --state-dir "$driver" --session reconnect ./e2e/session-ended.ad "${device[@]}" || exit 1
echo "Reconnect on start: all suites passed"
