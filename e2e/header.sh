#!/bin/bash
# e2e: seam:tmux-control
# e2e proves: `src/app/terminal.tsx` `src/topics/card-menu.ts` `src/components/terminal-header.tsx` `src/components/options-sheet.tsx` `src/lib/options-table.ts` `src/hooks/use-terminal-actions.ts` `src/tmux/attach.ts` `src/tmux/topology.ts` `src/tmux/client-sizing.ts`
#
# The Terminal Screen's Header: the ⋯ Options (ADR 0070, ADR 0076).
#
# What this proves, against the sandbox:
#
#   1  On Session 0, which is in no Topic and has no card, ⋯ has the
#      Session's menu under its name: Rename Session…, Move to Topic…,
#      Unbench, then the Pane's items, Zoom Pane and New Window, then Kill
#      Session… and Settings. With no New Window in…, New Window is not in a
#      Window submenu. The items that left ⋯ are not in it
#   2  New Window makes a Window in tmux
#   3  Unbench in ⋯ gives Session 0 a card above the Bench line on the Mac,
#      and ⋯ then has the Board Session's menu: Mark, Rename Session…, Move to
#      Topic…, Bench, Pin, the Pane's items and Kill Session…, which asks
#      first. Bench in ⋯ takes the card off the Board again
#   4  On a Topic's Session, ⋯ has the Topic's section first, under the Topic's
#      title, then Settle… and Settings last: Mark, Edit Topic…, Bench, Pin,
#      then the Pane's items. The Host declares topic-windows, so the Window
#      submenu has New Window and New Window in…
#
# Not here: the title, the Session name over the program, is
# src/components/terminal-header.test.tsx, and the Title Sheet's Windows are
# e2e/session-window-actions.sh. Rename Session… and Move to Topic… open the
# sheets of the Session Actions, which e2e/session-window-actions.sh and
# e2e/board-sessions.sh drive. The writes of the Topic's items are
# e2e/edit-topic.sh (Edit Topic…, Settle…) and e2e/add-session.sh (New Window
# in…), and the order of each place is src/topics/card-menu.test.ts.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. The checks read the menu in the tree, and tmux.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/header.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
SESSION=0
TOPIC="e2e Header Topic"
SNAPSHOT="$MUXIFY_E2E_ROOT/header-menu.json"

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; agent-device close >/dev/null 2>&1; exit 1; }

windows() { on_host "tmux list-windows -t '=$SESSION' | wc -l" | tr -d ' '; }
windows_are() { [ "$(windows)" = "$1" ]; }
# Whether Session 0 has a Board Session card on the Mac, as `yes` or `no`.
carded() {
  local id
  id=$(on_host "tmux list-sessions -F '#{session_id} #{session_name}'" | awk -v name="$SESSION" '$2 == name { print $1 }')
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["bench_line_board"]
cards = e["pinned"] + u["above"] + u["below"]
print("yes" if any(c.get("kind") == "session" and c.get("sessions") == [sys.argv[1]] for c in cards) else "no")' "$id"
}
carded_is() { [ "$(carded)" = "$1" ]; }

# The items of the open menu, top to bottom, joined by |. The Key Row's
# buttons are under the menu, in the same tree: a menu item is the Button
# whose parent is a cell. The section titles are the cells' StaticTexts.
menu_now() {
  agent-device snapshot --json >"$SNAPSHOT" 2>/dev/null || return 1
  python3 - "$SNAPSHOT" "${1:-items}" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
by = {n["index"]: n for n in nodes}
cell = lambda n: n.get("kind") == "cell" or "cell" in (n.get("type") or "").lower()
button = lambda n: n.get("kind") == "button" or (n.get("type") or "").lower() == "button"
seen = []
for n in nodes:
    label = n.get("label")
    if label and button(n) and cell(by.get(n.get("parentIndex"), {})) and label not in seen:
        seen.append(label)
if sys.argv[2] == "texts":
    seen = [n.get("label") for n in nodes if n.get("label") and not button(n)]
print("|".join(seen))
PY
}

# Opens ⋯, and waits for the item $1 in it. Pressed again if the menu did not
# come up: a press while the screen still settles does nothing at all.
open_options() {
  for _ in 1 2 3; do
    agent-device press 'label="Options"' >/dev/null 2>&1
    agent-device wait "role=button label=\"$1\"" 3000 >/dev/null 2>&1 && return 0
    agent-device wait stable 500 8000 >/dev/null 2>&1
  done
  fail "the Options menu never offered $1"
}
# Checks that the open menu's items are exactly $1.
menu_is() {
  local items
  items=$(menu_now)
  [ "$items" = "$1" ] || fail "⋯ has '$items', not '$1'"
  echo "     ⋯ has $1"
}
close_menu() {
  agent-device back >/dev/null 2>&1
  agent-device wait absent 'role=button label="Window"' 5000 >/dev/null 2>&1
}

echo "0/4  a Session with one Window, and a Topic with a Session"
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true" || fail "could not reach the dev Host"
topic=$(muxify topic new "$TOPIC" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || fail "no Topic"
mkdir -p "$MUXIFY_E2E_ROOT/header-topic"
muxify topic add-session "$MUXIFY_E2E_ROOT/header-topic" --topic "$topic" --json >/dev/null || fail "no Session in the Topic"
attach_session "$SESSION" "${device[@]}"
agent-device wait stable 500 8000 >/dev/null 2>&1

echo "1/4  ⋯ on a Session in no Topic has the Session's menu, the Pane's items, Kill Session… and Settings"
carded_is no || fail "Session $SESSION has a card on the Board before the run"
# The Session's items show once the Host Server's Listing has the Session.
open_options "Unbench"
# No New Window in… here, so New Window is not in a Window submenu.
# Zoom Pane says Unzoom Pane while the Window is zoomed.
ITEMS=$(menu_now)
case "$ITEMS" in
  "Rename Session…|Move to Topic…|Unbench|Zoom Pane|New Window|Kill Session…|Settings" | \
  "Rename Session…|Move to Topic…|Unbench|Unzoom Pane|New Window|Kill Session…|Settings") echo "     ⋯ has $ITEMS" ;;
  *) fail "⋯ has '$ITEMS'" ;;
esac
case "|$(menu_now texts)|" in *"|$SESSION|"*) echo "     its first section is under the name $SESSION" ;; *) fail "⋯ has no section titled $SESSION" ;; esac
for gone in "Font size −" "Copy Pane text" "Disconnect" "Compose" "Keyboard" "Split Pane" "Session" "Panes" "Configure chooser" "Copy log" "Chat View" "Edit Topic…" "Settle…" "Pin"; do
  case "|$(menu_now)|" in *"|$gone|"*) fail "⋯ still has $gone" ;; esac
done

echo "2/4  New Window makes a Window"
agent-device press 'role=button label="New Window"' >/dev/null 2>&1
wait_until 10 "a second Window in Session $SESSION" windows_are 2 || fail "New Window left $(windows) Window(s)"
echo "     Session $SESSION has 2 Windows"

echo "3/4  Unbench in ⋯ makes a Board Session, whose ⋯ has its card's menu"
open_options "Unbench"
agent-device press 'role=button label="Unbench"' >/dev/null 2>&1
wait_until 10 "a card of Session $SESSION on the Mac" carded_is yes || fail "Unbench in ⋯ gave Session $SESSION no card"
echo "     Session $SESSION has a card above the Bench line"
# The menu shows Bench once the Host Server's push has the card.
open_options "Bench"
ITEMS=$(menu_now)
python3 - "$ITEMS" <<'PY' || fail "⋯ of the Board Session is '$ITEMS'"
import sys
items = sys.argv[1].split("|")
mark = items[0] if items and items[0] in ("Mark as Read", "Mark as Unread") else None
assert mark, items
zoom = items[5] if len(items) > 5 and items[5] in ("Zoom Pane", "Unzoom Pane") else "Zoom Pane"
assert items == [mark, "Rename Session…", "Move to Topic…", "Bench", "Pin", zoom, "New Window", "Kill Session…", "Settings"], items
PY
echo "     ⋯ has $ITEMS"
agent-device press 'role=button label="Kill Session…"' >/dev/null 2>&1
agent-device wait 'role=button label="Kill Session"' 5000 >/dev/null 2>&1 || fail "Kill Session… in ⋯ did not ask first"
agent-device press 'role=button label="Cancel"' >/dev/null 2>&1
agent-device wait absent 'role=button label="Kill Session"' 5000 >/dev/null 2>&1 || fail "the Kill Session confirm did not close"
on_host "tmux has-session -t '=$SESSION'" || fail "a Cancel of Kill Session… stopped Session $SESSION"
echo "     Kill Session… asks first, and Cancel keeps the Session"
open_options "Bench"
agent-device press 'role=button label="Bench"' >/dev/null 2>&1
wait_until 10 "no card of Session $SESSION on the Mac" carded_is no || fail "Bench in ⋯ left the card of Session $SESSION"
echo "     Bench takes the card off the Board"

echo "4/4  ⋯ on a Topic's Session: the Topic's section first, under its title, then Settle… and Settings"
# Session 0 is on the Sessions tab, and the Topic's card on the Board tab.
bash "$(dirname "$0")/topics-tab.sh" || fail "Home does not open on the Board view"
HOME_VIEW=Board host_screen_open "${device[@]}"
agent-device wait "label=\"Topic $TOPIC\"" 15000 >/dev/null 2>&1 || fail "no card of $TOPIC on Home"
agent-device press "role=button label=\"Topic $TOPIC\"" >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "$TOPIC did not attach"
agent-device wait stable 500 8000 >/dev/null 2>&1
open_options "Settle…"
ITEMS=$(menu_now)
python3 - "$ITEMS" <<'PY' || fail "⋯ of $TOPIC is '$ITEMS'"
import sys
items = sys.argv[1].split("|")
mark = items[0] if items and items[0] in ("Mark as Read", "Mark as Unread") else None
assert mark, items
# Zoom Pane says Unzoom Pane while the Window is zoomed.
zoom = items[4] if len(items) > 4 and items[4] in ("Zoom Pane", "Unzoom Pane") else "Zoom Pane"
assert items == [mark, "Edit Topic…", "Bench", "Pin", zoom, "Window", "Settle…", "Settings"], items
PY
echo "     ⋯ has $ITEMS"
case "|$(menu_now texts)|" in *"|$TOPIC|"*) echo "     its first section is under the title $TOPIC" ;; *) fail "⋯ has no section titled $TOPIC" ;; esac
agent-device press 'role=button label="Window"' >/dev/null 2>&1
agent-device wait 'role=button label="New Window in…"' 5000 >/dev/null 2>&1 || fail "the Window submenu of a Topic has no New Window in…"
menu_is "New Window|New Window in…"
close_menu

agent-device close >/dev/null 2>&1
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true"
echo
echo "PASS: ⋯ has the Session's menu on a Session in no Topic, and its"
echo "      card's menu once it is a Board Session, New Window makes a"
echo "      Window, and on a Topic's Session the Topic's section comes first"
echo "      under its title, with Settle… and Settings last."
