#!/bin/bash
# e2e: journey:one-list
# e2e proves: `src/domain/one-list.ts` `src/domain/host-screen-move.ts` `src/domain/host-status.ts` `src/topics/sort-key.ts` `src/topics/host-writes.ts` `src/components/home-board.tsx` `src/components/home-drawn-sections.ts` `src/components/home-host-feed.tsx` `src/components/host-row.tsx` `src/app/new-topic.tsx` `src/ssh/__fixtures__/sort-key-cases.json`
#
# Home's one list of the Topics of every Host, against a sandboxed Muxify on
# this Mac (see e2e/sandbox.sh). Besides the dev Host, it saves a Second Host
# that reaches the same sandbox, and a Down Host on a closed port. So each
# Topic of the sandbox shows twice, once for each Host that is up, and the two
# copies have one sort key.
#
# It proves, with the Host CLI that has sort keys (desktop ADR 0138):
# - the Board is one list with no Host header, the copies of a Topic next to
#   each other, in the order of the Mac, with the Down Host in the bar's status button and
#   no row for it;
# - a Move to a target of the other Host's copy sends put_card with a key
#   between the two neighbours, and the Mac has the new order;
# - New Topic opens on the dev Host, and its Host row picks Second Host with the
#   typed title kept (ADR 0112);
# - Hide in the ⋯ menu of Second Host leaves one copy of each Topic, and the
#   record says hidden.
# Jest proves the order of the list, the keys and the status words
# (src/domain/one-list.test.ts, src/domain/host-screen-move.test.ts,
# src/navigation/home-one-list-move-journey.test.tsx).
#
# MUXIFY_HOST_CLI_DIR must name a Host CLI that has sort keys:
#
#   MUXIFY_HOST_CLI_DIR=<build/host-cli> bash e2e/one-list.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
DATA="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents"
RECORDS="$DATA/muxify-records.json"
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

snap_once() {
  agent-device snapshot -i --json >"$SNAPSHOT" 2>/dev/null && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 10 "a snapshot of the screen" snap_once; }

# The Topic cards on screen, top to bottom, one per line, with their y.
cards_on_screen() {
  snap || return 1
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
rows = sorted({(n["rect"]["y"], n["label"]) for n in nodes
               if (n.get("label") or "").startswith("Topic ") and "Reorder" not in n.get("type", "")})
print("\n".join(f"{round(y)} {label.removeprefix('Topic ').split(', on ')[0]}" for y, label in rows))
PY
}
# The labels of the cards, top to bottom, on one line.
order_on_screen() { cards_on_screen | awk '{ printf "%s%s", sep, $2; sep = " " } END { print "" }'; }
screen_is() { [ "$(order_on_screen)" = "$1" ]; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

bash "$(dirname "$0")/topics-tab.sh" || exit 1
: >"$MUXIFY_CONFIG"

new_topic() {
  local id
  id=$(muxify topic new "$1" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
  mkdir -p "$MUXIFY_E2E_ROOT/$1"
  muxify topic add-session "$MUXIFY_E2E_ROOT/$1" --topic "$id" --json >/dev/null || exit 1
}
for title in TA TB TC; do new_topic "$title"; done
muxify topic choose-unbenched --topic TA --topic TB --topic TC --json >/dev/null || exit 1

# The Mac's cards above the Bench line, on one line.
mac_listing() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
print(" ".join(c["topic"]["label"] for c in e["bench_line_board"]["above"]))'
}
mac_listing_is() { [ "$(mac_listing)" = "$1" ]; }

xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
python3 - "$RECORDS" <<'PY' || exit 1
import json, sys
path = sys.argv[1]
records = json.load(open(path))
dev = records["hosts"][0]
records["hosts"] = [dev, {**dev, "id": "e2e-second", "displayName": "Second Host"}, {**dev, "id": "e2e-down", "displayName": "Down Host", "port": 9}]
json.dump(records, open(path, "w"))
PY

agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null || fail "no Home"

echo "== The one list"
# Two copies of each Topic, side by side, in the Mac's order; no Host header.
wait_until 60 "each Topic twice in the Mac's order" screen_is "TA TA TB TB TC TC" || fail "the screen shows '$(order_on_screen)'"
# The Down Host is not live: the status button in the bar says so, with its Try again, and no row of the list changes (ADR 0087).
agent-device wait 'label="Host status"' 30000 >/dev/null || fail "no status button for Down Host"
agent-device press 'label="Host status"' --settle >/dev/null
agent-device wait 'label="Could not reach Down Host · Try again"' 5000 >/dev/null || fail "the status button does not list Down Host with Try again"
# Its Try again closes the menu: the Down Host stays down, and its state comes back.
agent-device press 'label="Could not reach Down Host · Try again"' --settle >/dev/null
wait_until 10 "the same order after the Down Host showed" screen_is "TA TA TB TB TC TC" || fail "the screen shows '$(order_on_screen)' after the Down Host showed"
echo "ok: one list, copies side by side, the Down Host in the status button and no row moved"

echo "== A move to a copy of the other Host"
# Picks the first TA, then the last target "Move below TC": TA goes below both copies of TC.
# Two cards have the label TA, so the touch goes to the centre of the first.
xy=$(cards_on_screen | awk 'NR == 1 { printf "%d", $1 + 20 }')
agent-device longpress 200 "$xy" 1000 --settle >/dev/null 2>&1
agent-device wait 'role=button label="Move…"' 5000 >/dev/null || fail "no Move… in the menu of TA"
agent-device press 'role=button label="Move…"' --settle >/dev/null
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of TA did not start"
agent-device wait 'label="Moving TA"' 5000 >/dev/null || fail "the bar's title does not say 'Moving TA'"
agent-device scroll bottom --settle >/dev/null 2>&1
snap || fail "no snapshot"
xy=$(python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
t = [n for n in nodes if n.get("label") == "Move below TC"]
r = max(t, key=lambda n: n["rect"]["y"])["rect"]
print(round(r["x"] + r["width"] / 2), round(r["y"] + r["height"] / 2))
PY
)
[ -n "$xy" ] || fail "no target Move below TC"
# shellcheck disable=SC2086
agent-device press $xy --settle >/dev/null
wait_until 10 "the Mac's order TB TC TA" mac_listing_is "TB TC TA" || fail "the Mac has '$(mac_listing)'"
agent-device scroll top --settle >/dev/null 2>&1
# The write went to the Mac's record: the other record reads the same Mac, and its reorder is the change of another Host, which waits behind Show (ADR 0083, 0088).
wait_until 10 "Show for the other Host's copy" press_show
wait_until 30 "the new order on screen" screen_is "TB TB TC TC TA TA" || fail "the screen shows '$(order_on_screen)'"
echo "ok: put_card with a key between the neighbours; the Mac and Home agree"

echo "== The Host row of New Topic"
# The row and its parts have one label, "Host, <name>", so the touch goes to the right end of the row, where the menu is.
host_row() {
  snap || return 1
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
rows = [n["rect"] for n in nodes if n.get("label") == f"Host, {sys.argv[2]}"]
if not rows: sys.exit(1)
r = max(rows, key=lambda r: r["width"])
print(round(r["x"] + r["width"] - 30), round(r["y"] + r["height"] / 2))
PY
}
first=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["hosts"][0]["displayName"])' "$RECORDS")
agent-device press 'role=button label="New"' --settle >/dev/null || fail "no New button"
agent-device press 'role=button label="New Topic"' --settle >/dev/null || fail "no New Topic in the menu"
agent-device wait 'label="Topic title"' 8000 >/dev/null || fail "no title field"
agent-device fill 'label="Topic title" editable=true' "Kept title" >/dev/null || fail "could not fill the title"
agent-device wait 'value="Kept title"' 5000 >/dev/null || fail "the title field stayed empty"
# The keyboard lifts the sheet after fill. Read the row's position when the sheet stops.
agent-device wait stable 500 8000 >/dev/null || fail "the sheet did not settle"
xy=$(host_row "$first") || fail "the Host row does not start on $first"
# shellcheck disable=SC2086
agent-device press $xy --settle >/dev/null || fail "could not press the Host row"
agent-device wait 'role=button label="Second Host"' 5000 >/dev/null || fail "the Host picker did not open"
agent-device press 'role=button label="Second Host"' --settle >/dev/null || fail "no Second Host in the menu of the Host row"
wait_until 10 "the Host row on Second Host" host_row "Second Host" >/dev/null || fail "the Host row did not change to Second Host"
agent-device wait 'value="Kept title"' 5000 >/dev/null || fail "the title is gone after the pick"
agent-device press 'role=button label="Cancel"' --settle >/dev/null
echo "ok: New Topic opens on the first Host, and the pick keeps the title"

echo "== Hide"
agent-device press 'role=button label="Hosts"' --settle >/dev/null || fail "no Hosts menu"
agent-device wait 'role=button label="Second Host"' 5000 >/dev/null || fail "no submenu of Second Host"
agent-device press 'role=button label="Second Host"' --settle >/dev/null
agent-device wait 'role=button label="Hide"' 5000 >/dev/null || fail "no Hide in the options of Second Host"
agent-device press 'role=button label="Hide"' --settle >/dev/null
wait_until 30 "one copy of each Topic" screen_is "TB TC TA" || fail "the screen shows '$(order_on_screen)'"
hidden=$(python3 -c 'import json, sys; print([h.get("hidden", False) for h in json.load(open(sys.argv[1]))["hosts"] if h["displayName"] == "Second Host"][0])' "$RECORDS")
[ "$hidden" = "True" ] || fail "the record of Second Host is not hidden: $hidden"
echo "ok: Hide leaves one copy of each Topic and is saved"

agent-device close >/dev/null 2>&1
echo "PASS"
