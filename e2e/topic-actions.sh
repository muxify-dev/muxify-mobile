#!/bin/bash
# e2e: journey:board
# e2e proves: `src/components/host-screen-row-view.tsx` `src/topics/card-menu.ts` `src/topics/topic-action.ts` `src/topics/act-on-card.ts` `src/topics/topic-drop.ts` `src/topics/bench-line.ts` `src/domain/host-screen-move.ts` `src/hooks/use-card-writes.ts` `src/app/index.tsx` `src/components/home-host-section.tsx` `src/components/home-list-parts.tsx` `src/components/tab-picker.tsx`
#
# Runs the long-press menu, Mark as Read and Unread, Move Bench Line Here, the Move (across the
# Bench line too), the Unbench, the Bench, the Settle, the Pin and Unpin and the Forget of the
# Topic cards on Home
# against a sandboxed Muxify on this Mac, the dev Host (see e2e/sandbox.sh). After each step it waits until the Mac, asked
# through the CLI, has the change, and then checks that Home shows
# the Mac's order.
#
# Jest proves the items of each card's menu and the write that each item sends
# (src/topics/card-menu.test.ts, src/topics/topic-action.test.ts,
# src/topics/host-writes.test.ts and src/components/home-host-live.test.tsx).
# This suite keeps the gestures, and a round trip to the Mac for each of them.
# Each write has one run here. Cancel Move is in e2e/go-to.sh, and a move on a
# Board Session card is in e2e/board-sessions.sh.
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
# and AG are below it, on the Bench. B1 is Unread. An Agent in AG is blocked.
# A card has no swipe: its menu has Mark as Read and Unread (ADR 0070). The
# sandbox's Host declares topic-windows, so each menu has New Window in… in
# place of Add a Session….

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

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
  wait_until 10 "a snapshot of the screen" snap_once "$only" && return 0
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
    # The list goes on to move after the drag.
    agent-device wait stable 500 8000 >/dev/null 2>&1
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
: >"$MUXIFY_CONFIG"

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
# The Pane's shell has exec'd the fake Agent: its process runs claude.
runs_claude() { [[ "$(ps -o comm= -p "$(tmux display-message -p -t "$1" '#{pane_pid}')")" == */claude ]]; }
wait_until 10 "the fake Agent in the Pane of AG" runs_claude "$agent_pane" || fail "the Pane of AG does not run claude"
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

mac_listing_is() { [ "$(mac_listing)" = "$1" ]; }

# The cards on the whole list, top to bottom, on one line. The list is taller
# than the screen: the bottom view goes on from the last card that the top view shows.
screen_order() {
  local top bottom
  scroll_to top
  top=$(cards_on_screen)
  scroll_to bottom
  bottom=$(cards_on_screen)
  python3 - "$top" "$bottom" <<'PY'
import sys
top, bottom = sys.argv[1].split("\n"), sys.argv[2].split("\n")
top, bottom = [c for c in top if c], [c for c in bottom if c]
print(" ".join(top + bottom[bottom.index(top[-1]) + 1:] if top and top[-1] in bottom else top + bottom))
PY
}
screen_shows() { [ "$(screen_order)" = "$1" ]; }

# Waits until the Mac's Listing is $1, then until the screen shows its cards in that order.
expect() {
  local want=$1 mac_order
  wait_until 10 "the Mac's Listing '$want'" mac_listing_is "$want" \
    || fail "the Mac has '$(mac_listing)', not '$want'"
  mac_order=$(python3 -c 'import re, sys; print(" ".join(re.sub(r"\(.*\)", "", w) for w in sys.argv[1].split() if w != "|"))' "$want")
  wait_until 60 "the cards '$mac_order' on screen" screen_shows "$mac_order" \
    || fail "the screen shows '$(screen_order)', the Mac '$mac_order'"
  echo "ok: $want"
}

# Relaunches the app on Home's Board, waits for card $1 (P1), and opens the Bench, which shows card $2 (B1).
open_host_screen() {
  agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
  agent-device wait 'label="Home view"' 15000 >/dev/null || fail "no Dev Host on Home"
  agent-device wait "label=\"Topic ${1:-P1}\"" 15000 >/dev/null || fail "no Topics on Home"
  press_pill
  agent-device press 'label="Bench"' >/dev/null
  # The Bench's cards move in under it.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  press_pill
  reveal "Topic ${2:-B1}" || fail "the Bench did not open"
}

# The labels of the open menu's buttons that are in the words $1 | $2, joined by |, in the order of the screen.
menu_buttons() {
  snap whole
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
words = set(filter(None, sys.argv[2].split("|")))
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
# The whole tree has the rows of Home behind the menu too, such as the Bench
# row's Bench: SwiftUI accessibility nodes, where the menu's items are context menu cells.
row = lambda n: n.get("role") == "SwiftUI.AccessibilityNode"
print("|".join(n["label"] for n in nodes if n.get("label") in words and n.get("type") == "Button" and not row(n)))
PY
}

# Long-presses card $1, checks that its menu is exactly $2 (labels joined by |), and presses $3.
menu() {
  local items
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 >/dev/null
  agent-device wait "role=button label=\"$3\"" 5000 >/dev/null || fail "no $3 in the menu of $1"
  items=$(menu_buttons "Bench|Unbench|Move|Move…|Move Up|Move Down|Move Bench Line Here|Move Bench Line Above|Move Bench Line Below|Pin|Unpin|Mark as Read|Mark as Unread|Edit Topic…|Add a Session…|New Window in…|Settle…|Forget…")
  [ "$items" = "$2" ] || fail "the menu of $1 is '$items', not '$2'"
  agent-device press "role=button label=\"$3\"" --settle >/dev/null
}

open_host_screen
expect "PinA PinB | P1 B2 G1 | B1(unread) P3 AG(blocked)"

echo "== Menu"
# The place section first: Unbench, Move…, Move Bench Line Here, Pin. Then Mark, edit, and the end.
menu B1 "Unbench|Move…|Move Bench Line Here|Pin|Mark as Read|Edit Topic…|New Window in…|Settle…|Forget…" "Mark as Read"
expect "PinA PinB | P1 B2 G1 | B1 P3 AG(blocked)"
menu B1 "Unbench|Move…|Move Bench Line Here|Pin|Mark as Unread|Edit Topic…|New Window in…|Settle…|Forget…" "Mark as Unread"
expect "PinA PinB | P1 B2 G1 | B1(unread) P3 AG(blocked)"
echo "ok: Mark as Read and Mark as Unread from the menu"

echo "== Move Bench Line Here"
# The line goes directly below the card: B1 shows.
menu B1 "Unbench|Move…|Move Bench Line Here|Pin|Mark as Read|Edit Topic…|New Window in…|Settle…|Forget…" "Move Bench Line Here"
expect "PinA PinB | P1 B2 G1 B1(unread) | P3 AG(blocked)"
# The last card above the line has no such item: the line is already below it.
menu B1 "Bench|Move…|Pin|Mark as Read|Edit Topic…|New Window in…|Settle…|Forget…" "Move…"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of B1 did not start"
# Cancel Move shows while the bar still slides out.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Cancel Move"' --settle >/dev/null
agent-device wait absent 'label="Cancel Move"' 5000 >/dev/null || fail "the move of B1 did not end"
# On the card above, it puts B1 back on the Bench.
menu G1 "Bench|Move…|Move Bench Line Here|Pin|Mark as Unread|Edit Topic…|New Window in…|Settle…|Forget…" "Move Bench Line Here"
expect "PinA PinB | P1 B2 G1 | B1(unread) P3 AG(blocked)"
echo "ok: Move Bench Line Here moves the line to below the card"

echo "== Move"
# Picks card $1 with Move… in its menu, then taps the target labelled $2.
move() {
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 --settle >/dev/null
  agent-device press 'role=button label="Move…"' --settle >/dev/null || fail "no Move… in the menu of $1"
  agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of $1 did not start"
  reveal "$2" || fail "no target $2 for $1"
  agent-device press "role=button label=\"$2\"" --settle >/dev/null || fail "no target $2 for $1"
}
move P3 "Move above B1"
expect "PinA PinB | P1 B2 G1 | P3 B1(unread) AG(blocked)"
move AG "Move above B1"
expect "PinA PinB | P1 B2 G1 | P3 AG(blocked) B1(unread)"
move P3 "Move above G1"
expect "PinA PinB | P1 B2 P3 G1 | AG(blocked) B1(unread)"
move G1 "Bench G1"
expect "PinA PinB | P1 B2 P3 | G1 AG(blocked) B1(unread)"
move B1 "Unbench B1"
expect "PinA PinB | P1 B2 P3 B1(unread) | G1 AG(blocked)"
move PinB "Move above PinA"
expect "PinB PinA | P1 B2 P3 B1(unread) | G1 AG(blocked)"
move P3 "Bench P3"
expect "PinB PinA | P1 B2 B1(unread) | P3 G1 AG(blocked)"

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
expect "PinB PinA | P1 B2 B1(unread) | G1 AG(blocked)"
[ "$(sessions_of P3)" -gt 0 ] || fail "Settle stopped the Sessions of P3"
echo "ok: Settle keeps the Sessions"

echo "== Pin and Unpin"
menu B2 "Bench|Move…|Move Bench Line Here|Pin|Mark as Unread|Edit Topic…|New Window in…|Settle…|Forget…" "Pin"
expect "PinB PinA B2 | P1 B1(unread) | G1 AG(blocked)"
# An Unpinned Topic goes last above the Bench line.
menu B2 "Move…|Unpin|Mark as Unread|Edit Topic…|New Window in…|Settle…|Forget…" "Unpin"
expect "PinB PinA | P1 B1(unread) B2 | G1 AG(blocked)"

echo "== Forget"
# Long-presses card $1, picks Forget…, then presses $2 in the alert.
forget() {
  reveal "Topic $1" || fail "no card $1"
  agent-device longpress "label=\"Topic $1\"" 1000 --settle >/dev/null
  agent-device press 'role=button label="Forget…"' --settle >/dev/null || fail "no Forget… in the menu of $1"
  agent-device press "role=button label=\"$2\"" --settle >/dev/null || fail "no $2 in the Forget alert of $1"
}
forget B2 "Forget and Stop Sessions"
expect "PinB PinA | P1 B1(unread) | G1 AG(blocked)"
[ "$(sessions_of B2)" -eq 0 ] || fail "Forget and Stop Sessions left a Session of B2"
echo "ok: Forget and Stop Sessions stops them"

agent-device close >/dev/null 2>&1
echo "PASS"
