#!/bin/bash
# e2e: journey:board
#
# Runs the long-press menu, the trailing swipe, the Move, the Unbench, the
# Settle, the Pin and Unpin and the Forget of the Topic cards on the Host Screen
# against a sandboxed Muxify on this Mac, the dev Host (see e2e/sandbox.sh). After each step it waits until the Mac, asked
# through the CLI, has the change, and then checks that the Host Screen shows
# the Mac's order.
#
# Mark as Unread sends `topic mark-unread --topic-only`, and a move inside a
# card on its own side of the Bench line sends `topic move --before`. The setup
# needs a muxify with the Bench line, and the phone needs one with `bench-line`.
# Give it to the sandbox with MUXIFY_HOST_CLI_DIR:
#
#   MUXIFY_HOST_CLI_DIR=<build/host-cli of muxify master> bash e2e/topic-actions.sh
#
# The cards are taller than the screen, under the Board and Sessions control,
# so the suite reads the list from its top and from its bottom, and scrolls a
# card into sight before it touches it.
#
# PinA and PinB are Pinned. P1, B2 and G1 are above the Bench line, and B1, P3
# and AG are below it, on the Bench. B1 is Unread. An Agent in AG is blocked,
# so AG has no swipe.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

# Writes the screen's tree to $SNAPSHOT. A snapshot taken while the screen moves can fail, so it tries again.
# `snap whole` writes the whole tree in place of the `-i` one. Read Buttons from
# it: `-i` can fold a Button into the Cell around it when the two have one label.
# A menu item's Cell and Button have one label, and so does the Bench row's.
snap() {
  local only=-i
  [ "${1:-}" = whole ] && only=
  for _ in $(seq 10); do
    agent-device snapshot $only --json >"$SNAPSHOT" 2>/dev/null && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null && return 0
    sleep 0.5
  done
  python3 -c "import json, sys; e = json.load(open(sys.argv[1])); print(json.dumps(e)[:900])" "$SNAPSHOT"
  return 1
}

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

# The Topic cards on screen, top to bottom, one per line.
cards_on_screen() {
  snap || return 1
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
rows = sorted({(n["rect"]["y"], n["label"]) for n in nodes
               if (n.get("label") or "").startswith("Topic ") and "Reorder" not in n.get("type", "")})
print("\n".join(label.removeprefix("Topic ") for _, label in rows))
PY
}

# Scrolls the list to its end $1, top or bottom. agent-device's scroll top
# can take the list for one already at its top, so a drag down brings it there.
scroll_to() {
  if [ "$1" = top ]; then
    agent-device gesture pan 200 300 0 400 300 >/dev/null 2>&1
    sleep 1
  else
    agent-device scroll bottom --settle >/dev/null 2>&1
  fi
}

# Scrolls the node labelled $1 into sight: it is in the list's top or its bottom.
# A row under the bar at the bottom is in the tree too, but a touch there goes
# to the bar, and a drag on the bar changes the tab, so the row must be above it.
reveal() {
  local end
  for end in "" top bottom; do
    [ -n "$end" ] && scroll_to "$end"
    snap && python3 - "$SNAPSHOT" "$1" <<'PY' && return 0
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
bar = min((n["rect"]["y"] for n in nodes if n.get("label") in ("Go to", "New")), default=float("inf"))
sys.exit(not any(n.get("label") == sys.argv[2] and n["rect"]["y"] + n["rect"]["height"] / 2 < bar - 8 for n in nodes))
PY
  done
  return 1
}

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

muxify topic mark-read --help 2>&1 | grep -q -- --topic-only \
  || { echo "this muxify has no topic mark-read --topic-only: put a newer one first on the PATH"; exit 1; }

bash "$(dirname "$0")/topics-tab.sh" || exit 1
printf 'topics:\n  tags:\n    personal: {}\n    work: {}\n' >"$MUXIFY_CONFIG"

new_topic() {
  local id
  id=$(muxify topic new "$1" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
  mkdir -p "$MUXIFY_E2E_ROOT/$1"
  muxify topic add-session "$MUXIFY_E2E_ROOT/$1" --topic "$id" --json >/dev/null || exit 1
}

# A new Topic goes directly above the Bench line. Choose Unbenched keeps P1, B2
# and G1 above it, in that order, and the other Topics go below it in their order.
for title in PinA PinB B2 B1 G1 P3 P1 AG; do new_topic "$title"; done
muxify topic pin --topic PinA --json >/dev/null || exit 1
muxify topic pin --topic PinB --json >/dev/null || exit 1
muxify topic choose-unbenched --topic P1 --topic B2 --topic G1 --json >/dev/null || exit 1
muxify topic mark-unread --topic-only --topic B1 --json >/dev/null || exit 1

# The Mac shows an Agent only in a Pane whose command is the Agent's.
ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
agent_pane=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^AG\// { print $2 }')
tmux send-keys -t "$agent_pane" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
sleep 1
tmux set -p -t "$agent_pane" @muxify_agent claude
tmux set -p -t "$agent_pane" @muxify_agent_status blocked

# The Mac's Listing as one line: pinned | above the Bench line | below it.
mac_listing() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
def cards(cs):
    return " ".join(c["topic"]["label"] + ("(" + c["mark"] + ")" if c.get("mark") else "") for c in cs)
u = e["bench_line_board"]
print(" | ".join([cards(e["pinned"]), cards(u["above"]), cards(u["below"])]))'
}

# Waits until the Mac's Listing is $1, then until the screen shows its cards in that order.
expect() {
  local want=$1 have screen mac_order
  for _ in $(seq 40); do
    have=$(mac_listing)
    [ "$have" = "$want" ] && break
    sleep 0.25
  done
  [ "$have" = "$want" ] || fail "the Mac has '$have', not '$want'"
  mac_order=$(python3 -c 'import re, sys; print(" ".join(re.sub(r"\(.*\)", "", w) for w in sys.argv[1].split() if w != "|"))' "$want")
  for _ in $(seq 20); do
    scroll_to top
    top=$(cards_on_screen)
    scroll_to bottom
    bottom=$(cards_on_screen)
    # The bottom view goes on from the last card that the top view shows.
    screen=$(python3 - "$top" "$bottom" <<'PY'
import sys
top, bottom = sys.argv[1].split("\n"), sys.argv[2].split("\n")
top, bottom = [c for c in top if c], [c for c in bottom if c]
print(" ".join(top + bottom[bottom.index(top[-1]) + 1:] if top and top[-1] in bottom else top + bottom))
PY
)
    [ "$screen" = "$mac_order" ] && { echo "ok: $want"; return 0; }
    sleep 0.5
  done
  fail "the screen shows '$screen', the Mac '$mac_order'"
}

# The vertical middle of the node labelled $1.
middle_y() {
  snap
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
node = next(n for n in json.load(open(sys.argv[1]))["data"]["nodes"] if n.get("label") == sys.argv[2])
print(int(node["rect"]["y"] + node["rect"]["height"] / 2))
PY
}

# Relaunches the app on the Host Screen, waits for card $1 (P1), and opens the Bench, which shows card $2 (B1).
open_host_screen() {
  agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
  agent-device wait 'label="Host Dev Host"' 15000 >/dev/null || fail "no Dev Host"
  agent-device press 'label="Host Dev Host"' --settle >/dev/null
  agent-device wait "label=\"Topic ${1:-P1}\"" 15000 >/dev/null || fail "no Topics on the Host Screen"
  agent-device press 'label="Bench"' --settle >/dev/null
  sleep 1
  reveal "Topic ${2:-B1}" || fail "the Bench did not open"
}

# Labels besides the base ones that menu() reads from the Move submenu, joined by |. Empty reads the base ones only.
MENU_EXTRA=

# The labels of the open menu's buttons that are in the words $1 | $2, joined by |, in the order of the screen.
menu_buttons() {
  snap whole
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
words = set(filter(None, sys.argv[2].split("|")))
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
# The whole tree has the rows of the list behind the menu too, such as the Bench
# row's Bench. A tree of the menu's window alone has no roles and no list.
parent = {n["index"]: n for n in nodes}
row = lambda n: parent.get(n.get("parentIndex"), {}).get("role") == "SwiftUI.ListCollectionViewCell"
print("|".join(n["label"] for n in nodes if n.get("label") in words and n.get("type") == "Button" and not row(n)))
PY
}

# Long-presses card $1, checks that its menu is exactly $2 (labels joined by |, Move is the submenu), and presses $3.
# An item of the Move submenu is $3 as "Move>Item": the submenu opens, its items must be exactly $4, and the item is pressed.
menu() {
  local items sub press=$3
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 --settle >/dev/null
  agent-device wait "role=button label=\"${press%%>*}\"" 5000 >/dev/null || fail "no ${press%%>*} in the menu of $1"
  items=$(menu_buttons "Mark as Read|Mark as Unread|Edit Topic…|Add a Session…|Pin|Unpin|Bench|Unbench|Move|Settle…|Forget…")
  [ "$items" = "$2" ] || fail "the menu of $1 is '$items', not '$2'"
  case "$press" in
    Move\>*)
      agent-device press 'role=button label="Move"' --settle >/dev/null || fail "no Move in the menu of $1"
      agent-device wait "role=button label=\"${press#Move>}\"" 5000 >/dev/null || fail "no ${press#Move>} in the Move menu of $1"
      sub=$(menu_buttons "Move Up|Move Down|Move…${MENU_EXTRA:+|$MENU_EXTRA}")
      [ "$sub" = "$4" ] || fail "the Move menu of $1 is '$sub', not '$4'"
      agent-device press "role=button label=\"${press#Move>}\"" --settle >/dev/null
      ;;
    *) agent-device press "role=button label=\"$press\"" --settle >/dev/null ;;
  esac
}

# Swipes card $1 left by $2 points, in $3 ms, from near the right edge of its row.
swipe() {
  reveal "Topic $1" || fail "no card $1"
  agent-device gesture pan 370 "$(middle_y "Topic $1")" "-$2" 0 "${3:-400}" >/dev/null || fail "no swipe on $1"
}

open_host_screen
expect "PinA PinB | P1 B2 G1 | B1(unread) P3 AG(blocked)"

echo "== Row menu"
menu B1 "Mark as Read|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Mark as Read"
expect "PinA PinB | P1 B2 G1 | B1 P3 AG(blocked)"
menu B1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Mark as Unread"
expect "PinA PinB | P1 B2 G1 | B1(unread) P3 AG(blocked)"
menu P3 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Move>Move Up" "Move Up|Move Down|Move…"
expect "PinA PinB | P1 B2 G1 | P3 B1(unread) AG(blocked)"
menu P3 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Unbench"
expect "PinA PinB | P1 B2 G1 P3 | B1(unread) AG(blocked)"
menu P3 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Bench"
expect "PinA PinB | P1 B2 G1 | P3 B1(unread) AG(blocked)"
menu AG "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Move>Move Up" "Move Up|Move Down|Move…"
expect "PinA PinB | P1 B2 G1 | P3 AG(blocked) B1(unread)"
menu G1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Move>Move Down" "Move Up|Move Down|Move…"
expect "PinA PinB | P1 B2 | G1 P3 AG(blocked) B1(unread)"
echo "ok: Move Down on the last card above the Bench line takes it across"
menu G1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Move>Move Up" "Move Up|Move Down|Move…"
expect "PinA PinB | P1 B2 G1 | P3 AG(blocked) B1(unread)"
menu PinB "Mark as Unread|Edit Topic…|Add a Session…|Unpin|Move|Settle…|Forget…" "Move>Move Up" "Move Up|Move Down|Move…"
expect "PinB PinA | P1 B2 G1 | P3 AG(blocked) B1(unread)"

echo "== Trailing swipe"
swipe B1 120
agent-device press 'role=button label="Mark as Read B1"' --settle >/dev/null || fail "no Read in the swipe of B1"
expect "PinB PinA | P1 B2 G1 | P3 AG(blocked) B1"
swipe B1 120
agent-device press 'role=button label="Mark as Unread B1"' --settle >/dev/null || fail "no Unread in the swipe of B1"
expect "PinB PinA | P1 B2 G1 | P3 AG(blocked) B1(unread)"
swipe B1 350 200
expect "PinB PinA | P1 B2 G1 | P3 AG(blocked) B1"
echo "ok: a full swipe marks B1 Read"
swipe AG 120
snap
python3 - "$SNAPSHOT" <<'PY' || fail "AG, with an Agent mark, has a swipe"
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
sys.exit(any((n.get("label") or "").startswith("Mark as") for n in nodes))
PY
echo "ok: AG has no swipe"
# A row with no swipe takes the drag as a tap and opens the Topic.
open_host_screen
swipe B1 120
agent-device wait 'label="Mark as Unread B1"' 3000 >/dev/null || fail "no Unread in the swipe of B1"
# As in Mail, a touch on the row while its buttons show closes them.
agent-device press 'label="Topic B1"' --settle >/dev/null
agent-device wait absent 'label="Mark as Unread B1"' 3000 >/dev/null || fail "the swipe of B1 did not close"
menu B1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Move>Move Up" "Move Up|Move Down|Move…"
expect "PinB PinA | P1 B2 G1 | P3 B1 AG(blocked)"
echo "ok: a long-press after a swipe opens the menu"

echo "== Move"
# Opens the Move submenu of the open menu of card $2 and presses its item $1.
press_move_item() {
  agent-device press 'role=button label="Move"' --settle >/dev/null || fail "no Move in the menu of $2"
  agent-device press "role=button label=\"$1\"" --settle >/dev/null || fail "no $1 in the Move menu of $2"
}
# Picks card $1 with Move… in its menu, then taps the target labelled $2.
move() {
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 --settle >/dev/null
  press_move_item "Move…" "$1"
  agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of $1 did not start"
  reveal "$2" || fail "no target $2 for $1"
  agent-device press "label=\"$2\"" --settle >/dev/null || fail "no target $2 for $1"
}
move AG "Move above B1"
expect "PinB PinA | P1 B2 G1 | P3 AG(blocked) B1"
move B2 "Move below G1"
expect "PinB PinA | P1 G1 B2 | P3 AG(blocked) B1"
move G1 "Trade P3"
expect "PinB PinA | P1 P3 B2 | G1 AG(blocked) B1"
move B1 "Unbench B1"
expect "PinB PinA | P1 P3 B2 B1 | G1 AG(blocked)"
move PinA "Move above PinB"
expect "PinA PinB | P1 P3 B2 B1 | G1 AG(blocked)"
move P3 "Bench P3"
expect "PinA PinB | P1 B2 B1 | P3 G1 AG(blocked)"
reveal "Topic AG" || fail "no card AG"
agent-device longpress 'label="Topic AG"' 1000 --settle >/dev/null
press_move_item "Move…" AG
agent-device press 'label="Cancel Move"' --settle >/dev/null || fail "no Cancel during a move"
agent-device wait absent 'label="Cancel Move"' 3000 >/dev/null || fail "Cancel did not end the move"
expect "PinA PinB | P1 B2 B1 | P3 G1 AG(blocked)"
echo "ok: Cancel ends a move with no change"

echo "== Move Bench Line"
# Each card offers a move only where it changes something, and the moves end as
# they began: the Mac's Listing is P1 B2 B1 above the line and P3 G1 AG below it.
MENU_EXTRA="Move Bench Line Above|Move Bench Line Below"
menu P3 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Move>Move Bench Line Below" "Move Up|Move Down|Move Bench Line Below|Move…"
expect "PinA PinB | P1 B2 B1 P3 | G1 AG(blocked)"
echo "ok: P3, right under the line, offers no Above, and its Below shows it"
menu B2 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Move>Move Bench Line Above" "Move Up|Move Down|Move Bench Line Above|Move Bench Line Below|Move…"
expect "PinA PinB | P1 | B2 B1 P3 G1 AG(blocked)"
echo "ok: Above puts the line under the card above B2, so B2 goes to the Bench"
menu B1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Move>Move Bench Line Below" "Move Up|Move Down|Move Bench Line Above|Move Bench Line Below|Move…"
expect "PinA PinB | P1 B2 B1 | P3 G1 AG(blocked)"
MENU_EXTRA=
echo "ok: Below on a Benched card shows it and every card above it"

echo "== Unbench a Dormant Topic"
menu B1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Bench"
expect "PinA PinB | P1 B2 | B1 P3 G1 AG(blocked)"
# B1 has no live Session now, so it is Dormant.
tmux list-sessions -F '#{session_name}' | grep '^B1' | while read -r name; do tmux kill-session -t "=$name"; done
for _ in $(seq 40); do
  muxify environment show --json | python3 -c 'import json, sys; e = json.load(sys.stdin); sys.exit(not any(c["kind"] == "topic" and c["topic"]["label"] == "B1" and c["topic"]["state"] == "dormant" for c in e["bench_line_board"]["below"]))' && break
  sleep 0.25
done
menu B1 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Unbench"
expect "PinA PinB | P1 B2 B1 | P3 G1 AG(blocked)"
echo "ok: a Dormant Topic is Unbenched"

echo "== Settle"
# Long-presses card $1, picks Settle…, then presses $2 in the alert.
settle() {
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 --settle >/dev/null
  agent-device press 'role=button label="Settle…"' --settle >/dev/null || fail "no Settle… in the menu of $1"
  agent-device press "role=button label=\"$2\"" --settle >/dev/null || fail "no $2 in the Settle alert of $1"
}
sessions_of() { tmux list-sessions -F '#{session_name}' | grep -c "^$1"; }
settle P3 "Settle"
expect "PinA PinB | P1 B2 B1 | G1 AG(blocked)"
[ "$(sessions_of P3)" -gt 0 ] || fail "Settle stopped the Sessions of P3"
echo "ok: Settle keeps the Sessions"
settle P1 "Settle and Stop Sessions"
expect "PinA PinB | B2 B1 | G1 AG(blocked)"
[ "$(sessions_of P1)" -eq 0 ] || fail "Settle and Stop Sessions left a Session of P1"
echo "ok: Settle and Stop Sessions stops them, and no Benched card comes up"

echo "== Mark as Read on a done Agent"
g1_pane=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^G1\// { print $2 }')
tmux send-keys -t "$g1_pane" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
sleep 1
tmux set -p -t "$g1_pane" @muxify_agent claude
tmux set -p -t "$g1_pane" @muxify_agent_status done
# The whole Topic Unread, then its own mark Read: only the Agent stays Unread, and the card shows done.
muxify topic mark-unread --topic G1 --json >/dev/null || exit 1
muxify topic mark-read --topic-only --topic G1 --json >/dev/null || exit 1
open_host_screen B2 G1
expect "PinA PinB | B2 B1 | G1(done) AG(blocked)"
menu G1 "Mark as Read|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Mark as Read"
expect "PinA PinB | B2 B1 | G1 AG(blocked)"
echo "ok: Mark as Read reads the done Agent too"

echo "== Pin and Unpin"
menu B2 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Pin"
expect "PinA PinB B2 | B1 | G1 AG(blocked)"
# An Unpinned Topic goes last above the Bench line.
menu B2 "Mark as Unread|Edit Topic…|Add a Session…|Unpin|Move|Settle…|Forget…" "Unpin"
expect "PinA PinB | B1 B2 | G1 AG(blocked)"

echo "== Mark as Unread on a card with a blocked Agent"
# AG shows blocked, so it had no Mark item before: its menu now offers Mark as Unread, and the Mac takes it.
menu AG "Mark as Unread|Edit Topic…|Add a Session…|Pin|Unbench|Move|Settle…|Forget…" "Mark as Unread"
expect "PinA PinB | B1 B2 | G1 AG(blocked)"
echo "ok: AG offers Mark as Unread and the Mac still lists it as blocked"

echo "== Edit Topic… and Add a Session… from the card"
# Renames card $1 to $2 in the Edit Topic sheet that the card's menu opens.
rename_from_card() {
  menu "$1" "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Edit Topic…"
  agent-device wait 'label="Topic title"' 8000 >/dev/null || fail "Edit Topic… did not open the sheet for $1"
  agent-device fill 'label="Topic title"' "$2" >/dev/null || fail "could not type the title of $1"
  agent-device wait stable 500 8000 >/dev/null
  agent-device press 'label="Save"' --settle >/dev/null || fail "no Save on the Edit Topic sheet of $1"
  agent-device wait absent 'label="Topic title"' 8000 >/dev/null || fail "the Edit Topic sheet of $1 did not close"
}
rename_from_card B1 "B1x"
expect "PinA PinB | B1x B2 | G1 AG(blocked)"
echo "ok: Edit Topic… renamed B1 on the Mac, and the card shows B1x"
rename_from_card B1x "B1"
expect "PinA PinB | B1 B2 | G1 AG(blocked)"
menu B2 "Mark as Unread|Edit Topic…|Add a Session…|Pin|Bench|Move|Settle…|Forget…" "Add a Session…"
agent-device wait 'label="Search folders"' 8000 >/dev/null || fail "Add a Session… did not open its sheet for B2"
agent-device press 'label="Cancel"' --settle >/dev/null || fail "no Cancel on the Add a Session sheet"
agent-device wait absent 'label="Search folders"' 8000 >/dev/null || fail "the Add a Session sheet did not close"
echo "ok: Add a Session… opens its sheet from B2's card, and Cancel leaves it as it was"

echo "== Forget"
# Long-presses card $1, picks Forget…, then presses $2 in the alert.
forget() {
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 --settle >/dev/null
  agent-device press 'role=button label="Forget…"' --settle >/dev/null || fail "no Forget… in the menu of $1"
  agent-device press "role=button label=\"$2\"" --settle >/dev/null || fail "no $2 in the Forget alert of $1"
}
forget G1 "Forget"
expect "PinA PinB | B1 B2 | AG(blocked)"
[ "$(sessions_of G1)" -gt 0 ] || fail "Forget stopped the Sessions of G1"
muxify topic list --json | grep -q '"G1"' && fail "the Mac still has G1"
echo "ok: Forget keeps the Sessions"
forget B2 "Forget and Stop Sessions"
expect "PinA PinB | B1 | AG(blocked)"
[ "$(sessions_of B2)" -eq 0 ] || fail "Forget and Stop Sessions left a Session of B2"
echo "ok: Forget and Stop Sessions stops them"

agent-device close >/dev/null 2>&1
echo "PASS"
