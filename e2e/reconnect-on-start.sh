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

# A relaunch shows "Trying to reconnect" with Go Home, and ends on that Session, Connected. Back from there to Home,
# Jest proves (src/navigation/reconnect-back-journey.test.tsx). The app connects in about 2 s, and agent-device can
# need 10 s for its first look, so the link is held through both stages of the wait.
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
slow_link
hold_link
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null || fail "the app did not start again"
agent-device wait 'id="connection-screen"' 30000 >/dev/null || fail "no Connection Screen on a cold start"
agent-device is visible 'role=button label="Go Home"' >/dev/null || fail "the Connection Screen has no Go Home"
agent-device wait 'label="This is taking longer than usual."' 15000 >/dev/null || fail "the slow stage did not appear"
agent-device wait 'label="Dev Host does not answer. Trying again."' 15000 >/dev/null || fail "the next stage did not name Dev Host"
release_link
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
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/reconnect.failure}
shots=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$shots" || exit 1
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
