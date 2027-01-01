#!/bin/bash
# e2e: journey:session-actions
# e2e proves: `src/app/rename.tsx` `src/components/sheet-write.tsx` `src/domain/pending-action.ts` `src/hooks/use-pending-action.ts` `src/hooks/use-host-write.ts` `src/app/move-to-topic.tsx` `src/components/title-sheet.tsx` `src/hooks/use-title-sheet.ts` `src/topics/session-action.ts` `src/topics/tmux-order.ts` `src/hooks/use-session-actions.ts` `src/hooks/use-tmux-writes.ts` `src/domain/title-rows.ts` `src/app/index.tsx` `src/components/home-sessions.tsx` `src/components/home-list-parts.tsx` `src/hooks/left-writes.ts` `src/domain/host-write.ts`
#
# The Session and Window Actions and Mark All as Read, against a sandboxed
# Muxify on this Mac, the dev Host (see e2e/sandbox.sh). After each step it
# waits until tmux or the Mac, asked through the CLI, has the change, and then
# until the screen shows it from the Host Server's push.
#
# - The Sessions tab: Rename Session…, Move to Topic…, Remove from Topic and
#   Kill Session… in a Session row's long-press menu. Remove from Topic is
#   offered only for the Session in a Topic, and Kill asks first.
# - The Title Sheet's Windows: Rename Window… and Close Window… in a Window
#   row's long-press menu. Close asks first.
# - A sheet whose write is slow can be left, by Cancel and by a swipe down, and
#   the write's end comes on Home as an Event (D2 B of the bad-connection brief).
# - Options for Dev Host: Mark All as Read. Mark as Unread on a Topic card is
#   e2e/topic-actions.sh.
#
#   bash e2e/session-window-actions.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/slow-launch.sh"
. "$(dirname "$0")/lib/keyboard.sh"
ROOT=$MUXIFY_E2E_ROOT
trap '[ -n "$RELAY" ] && kill $RELAY 2>/dev/null' EXIT

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

fail() { echo "FAIL: $*"; agent-device snapshot -i; agent-device close >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

# Writes the screen's tree to $SNAPSHOT. A snapshot taken while the screen moves can fail, so it tries again.
# `snap whole` writes the whole tree in place of the `-i` one. Read Buttons from
# it: `-i` can fold a Button into the Cell around it when the two have one label.
# A menu item's Cell and Button have one label, and so does the Bench row's.
snap_once() {
  agent-device snapshot $1 --json >"$SNAPSHOT" 2>/dev/null && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() {
  local only=-i
  [ "${1:-}" = whole ] && only=
  wait_until 10 "a snapshot of the screen" snap_once "$only"
}

# The labels of the menu items in $1 (joined by |) that are on screen now, in their order.
menu_items() {
  snap whole || return 1
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
words = sys.argv[2].split("|")
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
# The whole tree has the rows of Home behind the menu too, such as the Bench
# row's Bench: SwiftUI accessibility nodes, where the menu's items are context menu cells.
row = lambda n: n.get("role") == "SwiftUI.AccessibilityNode"
print("|".join(n["label"] for n in nodes if n.get("label") in words and n.get("type") == "Button" and not row(n)))
PY
}

has_session() { tmux has-session -t "=$1" 2>/dev/null; }
no_session() { ! has_session "$1"; }
window_names() { tmux list-windows -t '=0' -F '#{window_name}' | tr '\n' ' '; }
has_window() { [[ " $(window_names)" == *" $1 "* ]]; }
no_window() { ! has_window "$1"; }
# The Topic of the Session with tmux id $1, or none.
topic_of() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
print(next((s["topic"] or "none") for s in e["sessions"] if s["id"] == sys.argv[1]))' "$1"
}
in_no_topic() { [ "$(topic_of "$1")" = none ]; }
unread_topics() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["bench_line_board"]
print(sum(1 for c in e["pinned"] + u["above"] + u["below"] if c.get("mark") == "unread"))'
}
unread_topics_are() { [ "$(unread_topics)" = "$1" ]; }

# A Topic with one Session, which is Unread; a Session in no Topic; and a second Window in Session 0.
topic=$(muxify topic new Ship --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
mkdir -p "$MUXIFY_E2E_ROOT/ship"
muxify topic add-session "$MUXIFY_E2E_ROOT/ship" --topic "$topic" --json >/dev/null || exit 1
muxify topic mark-unread --topic-only --topic "$topic" --json >/dev/null || exit 1
in_topic_id=$(tmux list-sessions -F '#{session_id} #{session_name}' | awk '$2 != "0" { print $1; exit }')
[ -n "$in_topic_id" ] || fail "no Session in the Topic"
in_topic=$(tmux display-message -p -t "$in_topic_id" '#{session_name}')
tmux new-session -d -s scratch -c "$MUXIFY_E2E_ROOT" || exit 1
tmux new-window -d -t '=0:' -n logs || exit 1
[ "$(unread_topics)" = 1 ] || fail "the Topic is not Unread on the Mac"

# Long-presses the row labelled $1, checks that its menu is exactly $2, and presses $3.
menu() {
  local items
  agent-device wait "label=\"$1\"" 15000 >/dev/null || fail "no $1"
  # A Session row that is first in the list gives its label to the list around it.
  local role=""
  [[ "$1" == "Session "* ]] && role="role=button "
  agent-device longpress "${role}label=\"$1\"" 1000 >/dev/null
  agent-device wait "role=button label=\"$3\"" 5000 >/dev/null || fail "no $3 in the menu of $1"
  agent-device wait stable 300 5000 >/dev/null || fail "menu did not settle"
  items=$(menu_items "Rename Session…|Move to Topic…|Remove from Topic|Kill Session…|Rename Window…|Close Window…|Mark as Read|Mark as Unread")
  [ "$items" = "$2" ] || fail "the menu of $1 is '$items', not '$2'"
  agent-device press "role=button label=\"$3\"" --settle >/dev/null
}

# Types $2 into the name sheet's field $1 and saves.
rename_to() {
  agent-device wait "label=\"$1\" editable=true" 8000 >/dev/null || fail "the name sheet did not open"
  agent-device fill "label=\"$1\" editable=true" "$2" >/dev/null || fail "could not type into $1"
  # The typing takes the keyboard down for 2 to 3 s, and the sheet goes down with it. The screen can be still in that
  # time, so wait for the keyboard itself: it lifts Save.
  wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come back after the typing"
  agent-device press 'label="Save"' >/dev/null || fail "no Save on the name sheet"
  agent-device wait absent "label=\"$1\"" 8000 >/dev/null || fail "the name sheet did not close"
}

agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null || fail "no Dev Host on Home"
agent-device press 'label="Sessions"' >/dev/null 2>&1 || fail "no Sessions view on Home"
# A long-press while Home still moves opens no menu.
agent-device wait stable 500 8000 >/dev/null 2>&1

echo "== Sessions tab"
menu "Session scratch" "Rename Session…|Move to Topic…|Kill Session…" "Rename Session…"
rename_to "Session name" "renamed"
wait_until 10 "tmux Session renamed" has_session renamed || fail "tmux has no Session renamed"
agent-device wait 'label="Session renamed"' 10000 >/dev/null || fail "the Sessions tab does not show renamed"
echo "ok: Rename Session"

menu "Session $in_topic" "Rename Session…|Move to Topic…|Remove from Topic|Kill Session…" "Remove from Topic"
wait_until 10 "$in_topic in no Topic" in_no_topic "$in_topic_id" || fail "the Mac still has $in_topic in the Topic"
# That the row then offers no Remove from Topic is proved in Jest, in
# src/components/home-host-live.test.tsx. The push of the change redraws the
# rows: wait for them to settle before the next long-press.
agent-device wait stable 500 8000 >/dev/null
echo "ok: Remove from Topic"

menu "Session renamed" "Rename Session…|Move to Topic…|Kill Session…" "Kill Session…"
agent-device wait 'role=button label="Kill Session"' 5000 >/dev/null || fail "Kill Session… did not ask first"
has_session renamed || fail "tmux stopped the Session before the confirm"
agent-device press 'role=button label="Kill Session"' >/dev/null
wait_until 10 "no tmux Session renamed" no_session renamed || fail "tmux still has the Session renamed"
agent-device wait absent 'label="Session renamed"' 10000 >/dev/null || fail "the Sessions tab still shows renamed"
echo "ok: Kill Session"

echo "== Mark All as Read"
agent-device press 'role=button label="Hosts"' --settle >/dev/null
agent-device press 'role=button label="Dev Host"' --settle >/dev/null
agent-device press 'role="button" label="Mark All as Read"' >/dev/null || fail "no Mark All as Read in Options for Dev Host"
wait_until 10 "no Unread Topic on the Mac" unread_topics_are 0 || fail "the Mac still has an Unread Topic"
# Mark as Unread on a Topic card is e2e/topic-actions.sh.
echo "ok: Mark All as Read"

echo "== Title Sheet Windows"
agent-device press 'label="Sessions"' --settle >/dev/null || fail "no Sessions tab"
agent-device press 'role=button label="Session 0"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "never reached Connected"
# A press on the Header while the push onto the Terminal Screen still moves is lost.
agent-device wait stable 500 8000 >/dev/null 2>&1
open_title_sheet() {
  for _ in 1 2 3; do
    agent-device press 'id="header-title"' >/dev/null 2>&1
    agent-device wait 'label="Close Choose"' 8000 >/dev/null 2>&1 && return 0
  done
  fail "the Title Sheet never opened"
}
open_title_sheet
menu "logs" "Rename Window…|Close Window…" "Rename Window…"
rename_to "Window name" "tail"
wait_until 10 "tmux Window tail" has_window tail || fail "tmux has no Window tail: $(window_names)"
open_title_sheet
agent-device wait 'label="tail"' 10000 >/dev/null || fail "the Title Sheet does not show tail"
echo "ok: Rename Window"

menu "tail" "Rename Window…|Close Window…" "Close Window…"
agent-device wait 'role=button label="Close Window"' 5000 >/dev/null || fail "Close Window… did not ask first"
agent-device press 'role=button label="Close Window"' >/dev/null
wait_until 10 "no tmux Window tail" no_window tail || fail "tmux still has the Window tail"
agent-device wait absent 'label="tail"' 10000 >/dev/null || fail "the Title Sheet still shows tail"
echo "ok: Close Window"

echo "== Leaving a sheet while its write runs"
# The link holds the write until the sheet is gone. The sheet stays open while it runs,
# yet Cancel and a swipe down leave it, and the end comes on Home as an Event.
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
slow_link
agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null || fail "no Dev Host on Home after the relaunch"
agent-device press 'label="Sessions"' >/dev/null 2>&1 || fail "no Sessions view on Home"
agent-device wait stable 500 8000 >/dev/null 2>&1
sheet_down() {
  agent-device snapshot --json | python3 -c '
import json, sys
nodes = json.load(sys.stdin)["data"]["nodes"]
grabber = next(n["rect"] for n in nodes if n.get("label") == "Sheet Grabber")
print("grabber", grabber["y"], "screen", nodes[0]["rect"]["height"])
sys.exit(grabber["y"] < nodes[0]["rect"]["height"] * 0.5 or any(n.get("type") == "Keyboard" for n in nodes))'
}

# Types $2 into the name sheet's field $1 and saves over a held link, and leaves the sheet open for the caller to leave.
save_without_waiting() {
  agent-device wait "label=\"$1\" editable=true" 8000 >/dev/null || fail "the name sheet did not open"
  agent-device fill "label=\"$1\" editable=true" "$2" >/dev/null || fail "could not type into $1"
  wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come back after the typing"
  if [ "$2" = left-b ]; then
    # iOS raises this sheet above the keyboard. Wait for its 40% detent
    # before saving so the swipe starts on the grabber, even on a slow run.
    if ! sheet_down; then
      # Tap the key. `keyboard enter` types Return, and the keyboard can then come back over the lowered sheet.
      agent-device press 'label="return" role=key' >/dev/null || fail "could not press Return"
    fi
    wait_until 6 "the lowered rename sheet" sheet_down || fail "keyboard still up"
    agent-device wait stable 500 8000 >/dev/null || fail "sheet did not settle"
  fi
  hold_link
  agent-device press 'label="Save"' >/dev/null || fail "no Save on the name sheet"
}

# The Host names a Session that left its Topic again, so its name is read from tmux now.
now_named=$(tmux display-message -p -t "$in_topic_id" '#{session_name}')
menu "Session $now_named" "Rename Session…|Move to Topic…|Kill Session…" "Rename Session…"
save_without_waiting "Session name" "left-a"
agent-device press 'role=button label="Cancel"' >/dev/null || fail "Cancel does not work while the write runs"
agent-device wait absent 'label="Session name"' 8000 >/dev/null || fail "Cancel did not leave the sheet while the write runs"
release_link
agent-device wait 'label="Renamed to left-a"' 40000 >/dev/null || fail "Home shows no Event for the rename after Cancel"
wait_until 20 "tmux Session left-a" has_session left-a || fail "tmux has no Session left-a"
# Home keeps its list still while it is on screen (ADR 0083), so the row keeps its old name here.
echo "ok: Cancel leaves a sheet whose write runs"

menu "Session $now_named" "Rename Session…|Move to Topic…|Kill Session…" "Rename Session…"
save_without_waiting "Session name" "left-b"
agent-device wait 'role=button label="Saving…"' 8000 >/dev/null || fail "the rename is not pending"
agent-device wait stable 400 4000 >/dev/null || fail "Save did not settle"
sheet_down || fail "Save raised the sheet"
grabber=$(agent-device snapshot --json | python3 -c '
import json, sys
nodes = json.load(sys.stdin)["data"]["nodes"]
r = next(n["rect"] for n in nodes if n.get("label") == "Sheet Grabber")
# The accessibility container sometimes covers the whole sheet. The
# visible handle is always at its top edge, above the navigation bar.
print(round(r["x"] + r["width"]/2), round(r["y"] + 10), round(nodes[0]["rect"]["height"] - 45))
') || fail "no sheet grabber"
read -r x y bottom <<<"$grabber"
# Follow the sheet through the drag instead of giving it a short flick.
distance=$((bottom - y))
[ "$distance" -gt 100 ] || fail "the grabber is outside the sheet"
echo "drag the sheet from $x $y down $distance"
agent-device gesture pan "$x" "$y" 0 "$distance" 300 >/dev/null || fail "could not drag the grabber"
agent-device wait absent 'label="Session name"' 8000 >/dev/null || fail "a swipe down did not leave the sheet while the write runs"
# The sheet can leave the accessibility tree before its dismissal finishes.
agent-device wait 'label="Home view"' 5000 >/dev/null || fail "Home did not return"
agent-device wait stable 500 5000 >/dev/null || fail "the dismissal did not finish"
release_link
# The newest Event shows first, over the one of the first rename.
agent-device wait 'label="Renamed to left-b"' 40000 >/dev/null || fail "Home shows no Event for the rename after the swipe"
wait_until 20 "tmux Session left-b" has_session left-b || fail "tmux has no Session left-b"
echo "ok: a swipe down leaves a sheet whose write runs"

agent-device close >/dev/null 2>&1
echo "PASS"
