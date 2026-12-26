#!/bin/bash
# e2e: gesture:host-drag
# e2e proves: `src/hooks/use-set-host-disabled.ts` `src/hooks/use-delete-host.ts` `src/app/index.tsx` `src/app/settings.tsx` `src/components/push-row.tsx` `src/app/hosts.tsx` `src/app/host-form.tsx` `src/components/settings-page.tsx` `src/domain/host-order.ts` `src/components/home-sessions.tsx` `src/components/home-list-parts.tsx` `src/components/tab-picker.tsx` `src/settings/settings.ts`
#
# Home with three Hosts, and the Hosts page (Settings › Hosts), against a
# sandboxed Muxify on this Mac (see e2e/sandbox.sh). Besides the dev Host, it
# saves a Second Host that reaches the same sandbox, and a Down Host on a
# closed port.
#
# Edit in the bar of the Hosts page shows the drag handles, and a real drag
# writes the new order to the records. Turn Off in a row's menu turns a Host
# off: Home's Hosts menu has no submenu for it. The On switch in its Host form
# turns it on again on Save. The row's menu also offers Copy log, and its
# Delete Host asks with an Alert and deletes the Host. Home's order before and
# after the drop, ＋ and the Hide and Show of a Host, Jest proves with the
# whole app (src/settings/host-order-journey.test.tsx and
# src/settings/hosts-page-journey.test.tsx).
#
#   bash e2e/hosts.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
RECORDS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-records.json"

fail() { echo "FAIL: $1"; exit 1; }

# The Host names in the order the records hold them.
saved_order() {
  python3 -c 'import json, sys; print(" ".join(h["displayName"] for h in json.load(open(sys.argv[1]))["hosts"]))' "$RECORDS"
}

# Settings, then its Hosts row. Logs marks Settings, because Home's bar has
# a Hosts button too. ＋ in the bar marks the Hosts page.
open_hosts() {
  agent-device press 'role=button label="Settings"' >/dev/null 2>&1
  agent-device wait 'role=button label="Logs"' 8000 >/dev/null 2>&1 || fail "Settings did not open"
  # A press while Settings still slides in can land on nothing, so a press
  # that opened no Hosts page is tried again.
  local opened=""
  for _ in 1 2 3; do
    agent-device press 'role=button label="Hosts"' >/dev/null 2>&1
    agent-device wait 'label="Add Host"' 4000 >/dev/null 2>&1 && { opened=yes; break; }
  done
  [ -n "$opened" ] || fail "the Hosts row of Settings did not open the Hosts page"
}

# From the Hosts page back to Home.
back_home() {
  agent-device press 'id="BackButton"' >/dev/null 2>&1
  agent-device wait 'role=button label="Logs"' 8000 >/dev/null 2>&1 || fail "Back from the Hosts page did not show Settings"
  agent-device press 'id="BackButton"' >/dev/null 2>&1
  agent-device wait 'label="Home view"' 15000 >/dev/null 2>&1 || fail "Home did not come back"
}

xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
python3 - "$RECORDS" <<'PY' || exit 1
import json, sys
path = sys.argv[1]
records = json.load(open(path))
dev = records["hosts"][0]
records["hosts"] = [dev] + [
    {**dev, "id": "e2e-second", "displayName": "Second Host"},
    {**dev, "id": "e2e-down", "displayName": "Down Host", "port": 9},
]
json.dump(records, open(path, "w"))
PY

agent-device close >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null 2>&1 || fail "Home did not open"

open_hosts

agent-device snapshot -i | grep -q '\[button\] "Reorder' && fail "the Hosts page shows drag handles before Edit"
agent-device press 'role=button label="Edit"' >/dev/null 2>&1
agent-device wait 'role=button label="Done"' 5000 >/dev/null 2>&1 || fail "Edit did not turn into Done"

# The first Host's handle, dragged onto the last one's. A drag that the list
# did not take up is tried again: the first one can land while the list is
# still settling after it opened.
three_handles() { [ "$(agent-device snapshot -i | grep -c '\[button\] "Reorder')" = 3 ]; }
order_moved() { [ "$(saved_order)" != "Dev Host Second Host Down Host" ]; }
for _ in 1 2 3; do
  wait_until 5 "three drag handles" three_handles
  snap=$(agent-device snapshot -i)
  first=$(echo "$snap" | grep '\[button\] "Reorder' | sed -n 1p | grep -o '@e[0-9]*')
  last=$(echo "$snap" | grep '\[button\] "Reorder' | sed -n 3p | grep -o '@e[0-9]*')
  [ -n "$first" ] && [ -n "$last" ] || fail "no drag handles on the Hosts page after Edit"
  agent-device gesture drag "$first" "$last" 200 1500 300 >/dev/null 2>&1
  wait_until 2 "the drag to change the order" order_moved && break
done
[ "$(saved_order)" = "Second Host Down Host Dev Host" ] || fail "the records order is '$(saved_order)'"
agent-device press 'role=button label="Done"' >/dev/null 2>&1
agent-device wait 'label="Add Host"' 5000 >/dev/null 2>&1 || fail "Done did not bring ＋ back"
echo "ok: Edit showed the handles, and the drag wrote the order to the records"

# A press on a SwiftUI Toggle by its label lands on its container and does not
# flip it. This gives the centre of the smallest switch inside the frame of the
# switch labelled "$1", which is the control itself, or nothing while the
# snapshot has only the container. It reads the whole tree: the interactive one
# leaves the control out when agent-device reads the screen through XCTest.
switch_point() {
  agent-device snapshot --json 2>/dev/null | python3 -c '
import json, sys
nodes = json.load(sys.stdin)["data"]["nodes"]
outer = next((n["rect"] for n in nodes if n.get("label") == sys.argv[1]), None)
if outer:
    inside = lambda r: r["width"] < outer["width"] and r["x"] >= outer["x"] and r["y"] >= outer["y"] and r["x"] + r["width"] <= outer["x"] + outer["width"] and r["y"] + r["height"] <= outer["y"] + outer["height"]
    r = min((n["rect"] for n in nodes if "witch" in n.get("type", "") and inside(n["rect"])), key=lambda r: r["width"] * r["height"], default=None)
    if r: print(round(r["x"] + r["width"] / 2), round(r["y"] + r["height"] / 2))
' "$1"
}
# Keeps the point it found: the next snapshot can have only the container again.
switch_ready() { switch_point "$1" >"$MUXIFY_E2E_ROOT/switch-point"; [ -s "$MUXIFY_E2E_ROOT/switch-point" ]; }
press_switch() {
  local xy
  wait_until 8 "the control of the switch $1" switch_ready "$1" || fail "no control in the switch labelled $1"
  xy=$(cat "$MUXIFY_E2E_ROOT/switch-point")
  # shellcheck disable=SC2086
  agent-device press $xy >/dev/null 2>&1
}
disabled_flag() {
  python3 -c 'import json, sys; print(" ".join(str(h.get("disabled", False)) for h in json.load(open(sys.argv[1]))["hosts"] if h["displayName"] == "Dev Host"))' "$RECORDS"
}
disabled_is() { [ "$(disabled_flag)" = "$1" ]; }
# A long press opens the row's menu.
row_menu() {
  agent-device longpress "role=button label=\"$1\"" 1000 >/dev/null 2>&1
  agent-device wait "label=\"$2\"" 5000 >/dev/null 2>&1 || fail "no $2 in the menu of $1"
}
saved_names() {
  python3 -c 'import json, sys; print(" ".join(h["displayName"] for h in json.load(open(sys.argv[1]))["hosts"]))' "$RECORDS"
}
names_are() { [ "$(saved_names)" = "$1" ]; }

row_menu "Dev Host" "Copy log"
echo "ok: a long press offers Copy log"
agent-device press 'label="Turn Off"' >/dev/null 2>&1
wait_until 5 "the records to change" disabled_is "True"
[ "$(disabled_flag)" = "True" ] || fail "Turn Off in the menu did not turn Dev Host off in the records"
back_home
agent-device press 'role=button label="Hosts"' --settle >/dev/null 2>&1
agent-device wait 'role=button label="Second Host"' 8000 >/dev/null 2>&1 || fail "the Hosts menu of Home has no Second Host"
agent-device wait absent 'role=button label="Dev Host"' 8000 >/dev/null 2>&1 || fail "the Hosts menu of Home still has Dev Host, which is off"
agent-device back >/dev/null 2>&1
echo "ok: Turn Off in the row's menu took the Host's submenu off Home's Hosts menu"

open_hosts
agent-device press 'role=button label="Dev Host"' >/dev/null 2>&1
agent-device wait 'label="Dev Host on"' 8000 >/dev/null 2>&1 || fail "the Host form of Dev Host has no On switch"
press_switch "Dev Host on"
agent-device wait 500 >/dev/null 2>&1
[ "$(disabled_flag)" = "True" ] || fail "the On switch wrote the records before Save"
agent-device press 'role=button label="Save"' >/dev/null 2>&1
wait_until 5 "the records to change" disabled_is "False"
[ "$(disabled_flag)" = "False" ] || fail "the On switch and Save did not turn Dev Host on in the records"
agent-device wait 'label="Add Host"' 8000 >/dev/null 2>&1 || fail "Save did not go back to the Hosts page"
back_home
# A Host that connects changes the Hosts menu, and iOS can then close the open menu. Its Session shows once it is connected.
agent-device wait 'role=button label="Session 0, on Dev Host"' 25000 >/dev/null 2>&1 || fail "Dev Host did not connect after Save"
agent-device press 'role=button label="Hosts"' --settle >/dev/null 2>&1
agent-device wait 'role=button label="Dev Host"' 15000 >/dev/null 2>&1 || fail "the Hosts menu of Home does not have Dev Host turned on again"
agent-device back >/dev/null 2>&1
echo "ok: the On switch of the Host form turned the Host on again on Save"

open_hosts
row_menu "Down Host" "Delete Host"
agent-device press 'label="Delete Host"' >/dev/null 2>&1
agent-device wait 'label="Delete Down Host?"' 5000 >/dev/null 2>&1 || fail "Delete Host did not ask first"
[ "$(saved_names)" = "Second Host Down Host Dev Host" ] || fail "Delete Host deleted before the Alert's Delete: '$(saved_names)'"
agent-device press 'role=button label="Delete"' >/dev/null 2>&1
wait_until 5 "the records to change" names_are "Second Host Dev Host"
[ "$(saved_names)" = "Second Host Dev Host" ] || fail "the Alert's Delete left '$(saved_names)' in the records"
agent-device wait absent 'role=button label="Down Host"' 5000 >/dev/null 2>&1 || fail "the row of the deleted Down Host stays"
echo "ok: Delete Host in the menu asked, and deleted the Host"
agent-device close >/dev/null 2>&1
