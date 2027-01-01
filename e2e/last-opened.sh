#!/bin/bash
# e2e: journey:last-opened
# e2e proves: `src/domain/last-opened.ts` `src/hooks/use-last-opened.ts` `src/components/home-list-parts.tsx` `src/app/settings.tsx` `src/storage/store.ts`
#
# Mark Last Opened (ADR 0115) against the sandbox's Host: a real Attach writes
# the record, and Home draws the mark.
#
#   1  a Topic opened with the switch off leaves no mark on Home
#   2  the switch in Settings marks the card of that Topic at once
#   3  the Sessions view marks the Session's row, and a Disconnect from its
#      menu keeps the mark
#   4  after a relaunch, with no Attach, the card has the mark again
#   5  in the pictures of 2 and 4, one light and one dark, the card has the
#      tint and the card beside it has none
#
# Jest proves which row has the mark (src/domain/last-opened.test.ts), with the
# Bench and the No Topic row.
#
# Usage:  bash e2e/last-opened.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail
. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
DATA=$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents
SHOTS=${MUXIFY_E2E_SHOTS:-$MUXIFY_E2E_ROOT/shots}
mkdir -p "$SHOTS" || exit 1

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

# The Topic $1 above the Bench line, with one Session, whose name it prints.
topic_with_session() {
  local id
  id=$(muxify topic new "$1" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  muxify topic unbench --topic "$id" --json >/dev/null 2>&1
  mkdir -p "$MUXIFY_E2E_ROOT/$1"
  muxify topic add-session "$MUXIFY_E2E_ROOT/$1" --topic "$id" --json \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["session_name"])'
}

setting() {  # $1 = name, $2 = JSON value
  python3 - "$DATA/muxify-settings.json" "$1" "$2" <<'PY'
import json, sys
path, name, value = sys.argv[1:]
settings = json.load(open(path))
settings[name] = json.loads(value)
json.dump(settings, open(path, "w"))
PY
}

open_app() {
  agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
  agent-device wait 'label="Home view"' 25000 >/dev/null || fail "no Dev Host on Home"
}

capture() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device snapshot --json >"$SHOTS/$1.json" || fail "no tree for $1"
  xcrun simctl io "$DEVICE" screenshot "$SHOTS/$1.png" >/dev/null 2>&1 || fail "no picture for $1"
}

# The phone's Clients on the Session $1: a Listener asks for ignore-size.
no_client() { [ "$(tmux list-clients -t "=$1" -F '#{client_flags}' 2>/dev/null | grep -vc ignore-size)" = 0 ]; }

echo "== Setup"
bash "$(dirname "$0")/topics-tab.sh" || exit 1
setting appearance '"light"' || exit 1
SHIP=$(topic_with_session Ship) || fail "could not make Ship"
topic_with_session Dock >/dev/null || fail "could not make Dock"
open_app

echo "== With the switch off, an opened Topic leaves no mark"
agent-device wait 'role=button label="Topic Ship"' 15000 >/dev/null || fail "Home does not list Ship"
agent-device press 'role=button label="Topic Ship"' >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "Ship did not attach"
back_to_home
agent-device wait 'role=button label="Topic Ship"' 8000 >/dev/null || fail "Home has no plain card of Ship"
echo "ok: no mark"

echo "== The switch marks the card of the Topic opened before it"
agent-device press 'role=button label="Settings"' >/dev/null || fail "no Settings on Home"
agent-device scroll down 0.5 --until 'role=switch label="Mark Last Opened" hittable=true' --max-passes 8 --settle >/dev/null 2>&1
# The row's own switch covers the words too, and a press on them changes nothing: the knob is at its right end.
agent-device wait stable 500 8000 >/dev/null 2>&1
KNOB=$(agent-device snapshot --json 2>/dev/null | python3 -c '
import json, sys
r = next(n["rect"] for n in json.load(sys.stdin)["data"]["nodes"] if n.get("label") == "Mark Last Opened" and n.get("type") == "Switch")
print(int(r["x"] + r["width"] - 40), int(r["y"] + r["height"] / 2))') || fail "no Mark Last Opened in Settings"
agent-device press $KNOB >/dev/null
switch_on() { python3 -c 'import json, sys; sys.exit(json.load(open(sys.argv[1])).get("markLastOpened") is not True)' "$DATA/muxify-settings.json"; }
wait_until 5 "Mark Last Opened on" switch_on || fail "the press did not turn Mark Last Opened on"
back_to_home
agent-device wait 'role=button label="Topic Ship, Last opened"' 8000 >/dev/null || fail "Home does not mark Ship"
agent-device is exists 'role=button label="Topic Dock"' >/dev/null 2>&1 || fail "Home has no plain card of Dock"
capture light
echo "ok: Ship is marked, Dock is not"

echo "== The Sessions view marks the Session, and a Disconnect keeps the mark"
agent-device press 'role=button label="Sessions"' >/dev/null || fail "no Sessions in the view control"
ROW="role=button label=\"Session $SHIP, Last opened\""
agent-device wait "$ROW" 10000 >/dev/null || fail "the Sessions view does not mark $SHIP"
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device longpress "$ROW" 1000 >/dev/null
agent-device wait 'role=button label="Disconnect"' 5000 >/dev/null || fail "no Disconnect in the menu of $SHIP"
agent-device press 'role=button label="Disconnect"' --settle >/dev/null
wait_until 15 "no Client on $SHIP" no_client "$SHIP" || fail "the Attach is still on $SHIP"
agent-device wait "$ROW" 5000 >/dev/null || fail "the Disconnect took the mark away"
echo "ok: $SHIP is marked with no Attach"

echo "== After a relaunch the card has the mark again"
agent-device close >/dev/null 2>&1
xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1
bash "$(dirname "$0")/topics-tab.sh" || exit 1
setting appearance '"dark"' || exit 1
open_app
agent-device wait 'role=button label="Topic Ship, Last opened"' 15000 >/dev/null || fail "the restart lost the mark"
no_client "$SHIP" || fail "the relaunch attached to $SHIP"
capture dark
echo "ok: Ship is marked"

echo "== The tint is on the marked card only"
cat "$(dirname "$0")/lib/Screen.swift" "$(dirname "$0")/last-opened/tint.swift" | swift - "$SHOTS" || fail "the tint is wrong"

agent-device close >/dev/null 2>&1
echo "PASS"
