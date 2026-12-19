#!/bin/bash
# e2e: gesture:host-drag
# e2e proves: `src/hooks/use-set-host-disabled.ts` `src/app/index.tsx` `src/app/settings.tsx` `src/components/hosts-section.tsx` `src/components/settings-page.tsx` `src/components/log-menu.tsx` `src/domain/host-order.ts` `src/components/home-sessions.tsx` `src/components/home-list-parts.tsx` `src/components/tab-picker.tsx` `src/settings/settings.ts`
#
# Home with three Hosts, and the Host order in Settings, against a sandboxed
# Muxify on this Mac (see e2e/sandbox.sh). Besides the dev Host, it saves a
# Second Host that reaches the same sandbox, and a Down Host on a closed port.
#
# A real drag in Settings → Hosts writes the new order to the records, and a
# long press offers Copy log. The switch on a Host's row turns it off: Home
# shows no section for it, the row stays in Settings, and turning it on brings
# its section back. Home's order before and after the drop, and ＋ Add,
# Jest proves with the whole app (src/settings/host-order-journey.test.tsx).
#
#   bash e2e/hosts.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app
RECORDS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-records.json"

fail() { echo "FAIL: $1"; exit 1; }

# The Host names in the order the records hold them.
saved_order() {
  python3 -c 'import json, sys; print(" ".join(h["displayName"] for h in json.load(open(sys.argv[1]))["hosts"]))' "$RECORDS"
}

open_settings() {
  agent-device press 'role=button label="Settings"' >/dev/null 2>&1
  agent-device wait 'label="Add Host"' 8000 >/dev/null 2>&1 || fail "Settings did not open"
  agent-device wait 1500 >/dev/null 2>&1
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
agent-device wait 'label="Host status"' 25000 >/dev/null 2>&1 || fail "Home does not show the saved Hosts: no status button for the Down Host"

open_settings

# The first Host's handle, dragged onto the last one's. A drag that the list
# did not take up is tried again: the first one can land while the list is
# still settling after it opened.
for _ in 1 2 3; do
  snap=$(agent-device snapshot -i)
  first=$(echo "$snap" | grep '\[button\] "Reorder' | sed -n 1p | grep -o '@e[0-9]*')
  last=$(echo "$snap" | grep '\[button\] "Reorder' | sed -n 3p | grep -o '@e[0-9]*')
  [ -n "$first" ] && [ -n "$last" ] || fail "no drag handles in Settings → Hosts"
  agent-device gesture drag "$first" "$last" 200 1500 300 >/dev/null 2>&1
  agent-device wait 1000 >/dev/null 2>&1
  [ "$(saved_order)" != "Dev Host Second Host Down Host" ] && break
done
[ "$(saved_order)" = "Second Host Down Host Dev Host" ] || fail "the records order is '$(saved_order)'"
echo "ok: the drag wrote the order to the records"

# A press on a SwiftUI Toggle by its label lands on its container and does not
# flip it. This presses the centre of the smallest switch inside the frame of
# the switch labelled "$1", which is the control itself.
press_switch() {
  local xy
  xy=$(agent-device snapshot -i --json 2>/dev/null | python3 -c '
import json, sys
nodes = json.load(sys.stdin)["data"]["nodes"]
outer = next((n["rect"] for n in nodes if n.get("label") == sys.argv[1]), None)
if outer:
    inside = lambda r: r["x"] >= outer["x"] and r["y"] >= outer["y"] and r["x"] + r["width"] <= outer["x"] + outer["width"] and r["y"] + r["height"] <= outer["y"] + outer["height"]
    r = min((n["rect"] for n in nodes if "witch" in n.get("type", "") and inside(n["rect"])), key=lambda r: r["width"] * r["height"], default=outer)
    print(round(r["x"] + r["width"] / 2), round(r["y"] + r["height"] / 2))
' "$1")
  [ -n "$xy" ] || fail "no switch labelled $1"
  # shellcheck disable=SC2086
  agent-device press $xy >/dev/null 2>&1
}
disabled_flag() {
  python3 -c 'import json, sys; print(" ".join(str(h.get("disabled", False)) for h in json.load(open(sys.argv[1]))["hosts"] if h["displayName"] == "Dev Host"))' "$RECORDS"
}
press_switch "Dev Host on"
for _ in 1 2 3 4 5 6 7 8 9 10; do [ "$(disabled_flag)" = "True" ] && break; agent-device wait 500 >/dev/null 2>&1; done
[ "$(disabled_flag)" = "True" ] || fail "the switch did not turn Dev Host off in the records"
agent-device back >/dev/null 2>&1
agent-device wait 'label="Home view"' 8000 >/dev/null 2>&1 || fail "Home did not come back"
agent-device press 'role=button label="Hosts"' --settle >/dev/null 2>&1
agent-device wait 'role=button label="Second Host"' 8000 >/dev/null 2>&1 || fail "the Hosts menu of Home has no Second Host"
agent-device wait absent 'role=button label="Dev Host"' 8000 >/dev/null 2>&1 || fail "the Hosts menu of Home still has Dev Host, which is off"
agent-device back >/dev/null 2>&1
echo "ok: a Host turned off has no submenu in Home's Hosts menu"
open_settings
press_switch "Dev Host on"
for _ in 1 2 3 4 5 6 7 8 9 10; do [ "$(disabled_flag)" = "False" ] && break; agent-device wait 500 >/dev/null 2>&1; done
[ "$(disabled_flag)" = "False" ] || fail "the switch did not turn Dev Host on in the records"
agent-device back >/dev/null 2>&1
agent-device wait 'label="Home view"' 15000 >/dev/null 2>&1 || fail "Home did not come back"
agent-device press 'role=button label="Hosts"' --settle >/dev/null 2>&1
agent-device wait 'role=button label="Dev Host"' 15000 >/dev/null 2>&1 || fail "the Hosts menu of Home does not have Dev Host turned on again"
agent-device back >/dev/null 2>&1
echo "ok: a Host turned on again has its submenu back"
open_settings

agent-device longpress 'role=button label="Second Host"' >/dev/null 2>&1
agent-device wait 'label="Copy log"' 5000 >/dev/null 2>&1 || fail "no Copy log on a long press"
echo "ok: a long press offers Copy log"
agent-device close >/dev/null 2>&1
