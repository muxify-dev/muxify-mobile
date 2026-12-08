#!/bin/bash
# e2e: journey:board
# e2e proves: `src/app/hosts/*` `src/app/move-to-topic.tsx` `src/topics/move-to-topic.ts` `src/topics/session-action.ts` `src/topics/board-card.ts` `src/topics/bench-line.ts` `src/domain/host-screen-move.ts` `src/hooks/use-session-actions.ts` `src/hooks/use-card-writes.ts`
#
# Runs the Board Session cards on the Host Screen against a sandboxed Muxify on
# this Mac, the dev Host (see e2e/sandbox.sh): their menus, moves and writes,
# and Move to Topic from the Terminal's Session menu.
# After each write it waits until the Mac, asked through the CLI, has the
# change, and then checks that the Host Screen shows the Mac's order.
#
# The Host CLI must send Dormant Board Sessions and the Bench line, as one built
# from muxify's master does. Give it to the sandbox with MUXIFY_HOST_CLI_DIR:
#
#   MUXIFY_HOST_CLI_DIR=<build/host-cli of muxify master> bash e2e/board-sessions.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail
. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

# The suite stops and starts the Host's tmux server. Make sure this one is the
# sandbox's, before the first step and again before the restart.
# /tmp is a link to /private/tmp, and tmux gives the resolved path.
sandbox_server() {
  case "$(tmux display-message -p '#{socket_path}' 2>/dev/null)" in
    "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) return 0 ;;
    *) return 1 ;;
  esac
}
sandbox_server || { echo "tmux is not the sandbox's server"; exit 1; }

# The Mac's Board as one line: pinned | above the Bench line | below it. A live
# Board Session by its Session's name, a Dormant card with a trailing ~.
mac_listing() {
  muxify environment show --json | python3 -c '
import json, subprocess, sys
e = json.load(sys.stdin)
out = subprocess.run(["tmux", "list-sessions", "-F", "#{session_id} #{session_name}"], capture_output=True, text=True).stdout
names = dict(line.split(" ", 1) for line in out.splitlines() if " " in line)
def one(c):
    k = c["kind"]
    if k == "topic":
        t = c["topic"]
        return t["label"] + ("~" if t.get("state") == "dormant" else "")
    if k == "session":
        return names.get(c["sessions"][0], c["sessions"][0])
    if k == "dormant_session":
        return c["name"] + "~"
    return "?" + k
def cards(cs):
    return " ".join(one(c) for c in cs)
u = e["bench_line_board"]
print(" | ".join([cards(e["pinned"]), cards(u["above"]), cards(u["below"])]).strip())'
}

fail() {
  echo "FAIL: $*"
  echo "Mac: $(mac_listing)"
  agent-device close >/dev/null 2>&1
  exit 1
}

gone() { ! kill -0 "$1" 2>/dev/null; }

# Stops the sandbox's tmux server and starts it again with Session 0, as a
# restart of tmux on the Host does.
restart_tmux() {
  sandbox_server || fail "tmux is not the sandbox's server"
  local old
  old=$(tmux display-message -p '#{pid}')
  tmux kill-server
  # The new server takes the same socket, so the old one must have gone.
  wait_until 5 "the old tmux server to stop" gone "$old" || fail "the old tmux server did not stop"
  tmux -f /dev/null new-session -d -s 0 -c "$MUXIFY_E2E_ROOT" \
    "env PS1='\$ ' BASH_SILENCE_DEPRECATION_WARNING=1 bash --noprofile --norc" || exit 1
  sandbox_server || fail "the new tmux server is not the sandbox's"
}

# A Session at a folder of its own, unbenched: a Board Session, last above the Bench line.
new_board_session() {
  mkdir -p "$MUXIFY_E2E_ROOT/$1"
  muxify session new "$MUXIFY_E2E_ROOT/$1" --name "$1" --json >/dev/null || exit 1
  muxify topic unbench --session "$1" --json >/dev/null || exit 1
}

new_topic() {
  local id
  id=$(muxify topic new "$1" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
  mkdir -p "$MUXIFY_E2E_ROOT/$1"
  muxify topic add-session "$MUXIFY_E2E_ROOT/$1" --topic "$id" --json >/dev/null || exit 1
}

# Writes the screen's tree to $SNAPSHOT. A snapshot taken while the screen moves can fail, so it tries again.
# `snap whole` writes the whole tree in place of the `-i` one. Read Buttons from
# it: `-i` can fold a Button into the Cell around it when the two have one label.
# A menu item's Cell and Button have one label, and so does the Bench row's.
snap() {
  local only=-i
  [ "${1:-}" = whole ] && only=
  wait_until 15 "a snapshot of the screen" snap_once $only 2>/dev/null
}
snap_once() {
  agent-device snapshot "$@" --json >"$SNAPSHOT" 2>/dev/null \
    && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}

# The cards on screen, top to bottom: a Topic or a Board Session by its name.
cards_on_screen() {
  snap || return 1
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
rows = set()
for n in nodes:
    label = n.get("label") or ""
    kind = n.get("type", "") + n.get("role", "")
    if "Reorder" in kind:
        continue
    if label.startswith("Topic ") or label.startswith("Session "):
        rows.add((n["rect"]["y"], label.split(" ", 1)[1]))
print("\n".join(label for _, label in sorted(rows)))
PY
}

scroll_to() {
  if [ "$1" = top ]; then
    agent-device gesture pan 200 300 0 400 300 >/dev/null 2>&1
    # The list reads from its top once it stops scrolling.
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

# The whole list, read from its top and its bottom.
screen_order() {
  local top bottom
  scroll_to top
  top=$(cards_on_screen)
  scroll_to bottom
  bottom=$(cards_on_screen)
  python3 - "$top" "$bottom" <<'PY'
import sys
top, bottom = [c for c in sys.argv[1].split("\n") if c], [c for c in sys.argv[2].split("\n") if c]
# The bottom view goes on from the last card that the top view shows.
print(" ".join(top + bottom[bottom.index(top[-1]) + 1:] if top and top[-1] in bottom else top + bottom))
PY
}

# The Mac's listing $1 as the screen's order: no section lines, no Dormant marks.
as_screen() {
  python3 -c 'import sys; print(" ".join(w.rstrip("~") for w in sys.argv[1].split() if w != "|"))' "$1"
}

mac_is() { [ "$(mac_listing)" = "$1" ]; }
screen_is() { [ "$(screen_order)" = "$1" ]; }

# Waits until the Mac's listing is $1.
expect_mac() {
  wait_until 15 "the Mac's listing '$1'" mac_is "$1" 2>/dev/null || fail "the Mac has '$(mac_listing)', not '$1'"
}

# Waits until the Mac's listing is $1, then until the screen shows its cards in that order.
expect() {
  expect_mac "$1"
  wait_until 60 "the screen in the Mac's order" screen_is "$(as_screen "$1")" 2>/dev/null \
    || fail "the screen shows '$(screen_order)', the Mac '$(as_screen "$1")'"
  echo "ok: $1"
}

# Relaunches the app on the Host Screen, waits for $1, and opens the Bench.
open_host_screen() {
  agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
  wait_until 30 "Home or the Host Screen" home_or_host_screen 2>/dev/null
  if agent-device is exists 'label="Host Dev Host"' >/dev/null 2>&1; then
    agent-device press 'label="Host Dev Host"' --settle >/dev/null
  fi
  agent-device wait 'label="Host Options"' 15000 >/dev/null || fail "no Host Screen"
  agent-device wait "label=\"$1\"" 15000 >/dev/null || fail "no $1 on the Host Screen"
  reveal "Bench" || fail "no Bench row"
  agent-device press 'label="Bench"' --settle >/dev/null
  # The Bench's cards slide in under the row before the list can be read.
  agent-device wait stable 500 8000 >/dev/null 2>&1
}
# The app opens on the screen it was on last. From a Terminal it goes Back,
# once the Terminal has stopped moving: a Back while it slides in is lost.
home_or_host_screen() {
  agent-device is exists 'label="Host Dev Host"' >/dev/null 2>&1 && return 0
  agent-device is exists 'label="Host Options"' >/dev/null 2>&1 && return 0
  if agent-device is exists 'id="pane-command"' >/dev/null 2>&1; then
    agent-device wait stable 500 8000 >/dev/null 2>&1
    agent-device back >/dev/null 2>&1
  fi
  return 1
}

# The labels of the open long-press menu's buttons that are in the words $1, joined by |.
menu_buttons() {
  snap whole
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
words = set(sys.argv[2].split("|"))
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
# The whole tree has the rows of the list behind the menu too, such as the Bench
# row's Bench. A tree of the menu's window alone has no roles and no list.
parent = {n["index"]: n for n in nodes}
row = lambda n: parent.get(n.get("parentIndex"), {}).get("role") == "SwiftUI.ListCollectionViewCell"
print("|".join(n["label"] for n in nodes if n.get("label") in words and n.get("type") == "Button" and not row(n)))
PY
}

FIRST_WORDS="Mark as Read|Mark as Unread|Pin|Unpin|Bench|Unbench|Reopen|Start Fresh|Move|Settle…|Forget…|Edit Topic…|Add a Session…|Rename Session…|Move to Topic…|Kill Session…"
SUB_WORDS="Move Up|Move Down|Move…"

# The menu items of the open long-press menu, joined by |. Move is the submenu.
menu_items() { menu_buttons "$FIRST_WORDS"; }

# Whether the open menu's items include $1.
menu_lists() { case "|$(menu_items)|" in *"|$1|"*) return 0 ;; esac; return 1; }

# Presses Move in the open menu, then item $1 of the submenu, which must hold exactly $2.
press_in_move() {
  local sub
  agent-device press 'role=button label="Move"' --settle >/dev/null || fail "no Move in the open menu"
  agent-device wait "role=button label=\"$1\"" 5000 >/dev/null || fail "no $1 in the Move menu"
  sub=$(menu_buttons "$SUB_WORDS")
  [ -z "${2:-}" ] || [ "$sub" = "$2" ] || fail "the Move menu is '$sub', not '$2'"
  agent-device press "role=button label=\"$1\"" --settle >/dev/null
}

# Long-presses card $1, checks that its menu is exactly $2 (labels joined by |, Move is the submenu), and presses $3.
# An item of the Move submenu is $3 as "Move>Item", and $4 is what the submenu must hold.
menu() {
  local items press=$3
  reveal "$1" || fail "no card $1"
  agent-device longpress "label=\"$1\"" 1000 --settle >/dev/null
  agent-device wait "role=button label=\"${press%%>*}\"" 5000 >/dev/null || fail "no ${press%%>*} in the menu of $1"
  wait_until 5 "the menu of $1 reads with ${press%%>*}" menu_lists "${press%%>*}" || fail "the menu of $1 never read with ${press%%>*}"
  items=$(menu_items)
  [ "$items" = "$2" ] || fail "the menu of $1 is '$items', not '$2'"
  echo "ok: the menu of $1 is $items"
  case "$press" in
    Move\>*) press_in_move "${press#Move>}" "${4:-}" ;;
    *) agent-device press "role=button label=\"$press\"" --settle >/dev/null ;;
  esac
}

# The labels of the move targets in $SNAPSHOT, one a line.
targets_in_snapshot() {
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    label = n.get("label") or ""
    kind = (n.get("type", "") + n.get("role", "")).lower()
    if "button" in kind and (label.startswith(("Move above ", "Move below ", "Trade ", "Bench ", "Unbench "))):
        print(label)
PY
}

# The labels of the move targets on screen, read from the top and the bottom, sorted.
move_targets() {
  local top bottom
  scroll_to top
  snap whole
  top=$(targets_in_snapshot)
  scroll_to bottom
  snap whole
  bottom=$(targets_in_snapshot)
  printf '%s\n%s\n' "$top" "$bottom" | grep -v '^$' | LC_ALL=C sort -u | paste -sd '|' -
}

# Waits for the Terminal on Session $2 after $1, then goes back to the Host Screen.
attaches() {
  agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "no Terminal after $1"
  agent-device is text 'id="attached-session"' "$2" >/dev/null 2>&1 || fail "$1 attached to '$(agent-device get text 'id="attached-session"' 2>/dev/null)', not $2"
  echo "ok: $1 attached to $2"
  # A Back while the Terminal slides in is lost, and the list is read once the
  # Host Screen has slid back.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device back >/dev/null 2>&1
  agent-device wait 'label="Host Options"' 8000 >/dev/null || fail "Back did not reach the Host Screen"
  agent-device wait stable 500 8000 >/dev/null 2>&1
}

# Taps Dormant card $1, and checks the action sheet: Reopen, Start Fresh, Cancel. Then presses $2.
wake_by_tap() {
  reveal "Session $1" || fail "no card $1"
  agent-device press "label=\"Session $1\"" --settle >/dev/null
  agent-device wait 'label="Reopen" hittable=true' 8000 >/dev/null || fail "a tap on Dormant $1 gave no Reopen"
  agent-device is exists 'label="Start Fresh" hittable=true' >/dev/null 2>&1 || fail "a tap on Dormant $1 gave no Start Fresh"
  agent-device is exists 'label="Cancel" hittable=true' >/dev/null 2>&1 || fail "a tap on Dormant $1 gave no Cancel"
  echo "ok: a tap on Dormant $1 asks Reopen, Start Fresh or Cancel"
  agent-device press "label=\"$2\" hittable=true" --settle >/dev/null || fail "no $2 in the sheet of $1"
}

# Checks that the row of card $2 shows the word Dormant when $1 is yes, and does not when $1 is no.
dormant_mark() {
  reveal "$2" || fail "no card $2"
  wait_until 10 "the row of $2 to show Dormant: $1" row_marked "$1" "$2" 2>/dev/null && return 0
  row_marked "$1" "$2"
  [ $? = 1 ] || fail "no row of $2 in the full tree"
  [ "$1" = yes ] && fail "the row of $2 does not say Dormant"
  fail "the row of live $2 says Dormant"
}
# Whether the row of card $2 shows Dormant as $1 asks: 0 yes, 1 no, 2 no row of
# $2 on screen, 3 no snapshot.
row_marked() {
  agent-device snapshot --json >"$SNAPSHOT" 2>/dev/null || return 3
  python3 - "$SNAPSHOT" "$2" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
card = next((n["rect"] for n in nodes if n.get("label") == sys.argv[2]), None)
if card is None:
    sys.exit(2)
inside = lambda r: card["y"] <= r["y"] + r["height"] / 2 <= card["y"] + card["height"]
marked = any(n.get("label") == "Dormant" and "StaticText" in n.get("type", "") and inside(n["rect"]) for n in nodes)
sys.exit(marked != (sys.argv[3] == "yes"))
PY
}

windows_of() { tmux list-windows -t "=$1" -F '#{window_id}' 2>/dev/null | wc -l | tr -d ' '; }

echo "== Setup"
bash "$(dirname "$0")/topics-tab.sh" || exit 1
printf 'topics:\n  tags:\n    personal: {}\n    work: {}\n' >"$MUXIFY_CONFIG"
# Pinned: TopA, bspin. Above the Bench line: bsplace, bsguest, bsextra. Bench: TopB.
new_topic TopA
muxify topic pin --topic TopA --json >/dev/null || exit 1
for name in bsplace bspin bsguest; do new_board_session "$name"; done
muxify topic pin --session bspin --json >/dev/null || exit 1
new_topic TopB
muxify topic bench --topic TopB --json >/dev/null || exit 1
new_board_session bsextra
expect_mac "TopA bspin | bsplace bsguest bsextra | TopB"
echo "Mac: $(mac_listing)"

echo "== The Board tab"
open_host_screen "Session bspin"
snap
python3 - "$SNAPSHOT" <<'PY' || fail "the tab control is not Board and Sessions"
import json, sys
labels = [n.get("label") for n in json.load(open(sys.argv[1]))["data"]["nodes"]]
assert "Board" in labels, "no Board tab"
assert "Topics" not in labels, "a Topics label is on the Host Screen"
assert "Sessions" in labels, "no Sessions tab"
PY
echo "ok: the Host Screen's tabs are Board and Sessions, with no Topics"
expect "TopA bspin | bsplace bsguest bsextra | TopB"
scroll_to top

echo "== Live Board Sessions: menus and moves"
menu "Session bspin" "Mark as Unread|Rename Session…|Move to Topic…|Unpin|Move|Kill Session…" "Move>Move Up" "Move Up|Move Down|Move…"
expect "bspin TopA | bsplace bsguest bsextra | TopB"
menu "Session bsguest" "Mark as Unread|Rename Session…|Move to Topic…|Pin|Bench|Move|Kill Session…" "Move>Move…" "Move Up|Move Down|Move…"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of bsguest did not start"
targets=$(move_targets)
[ "$targets" = "Bench bsguest|Move above bsplace|Move below bsextra|Trade TopB" ] || fail "the targets of bsguest are '$targets'"
echo "ok: the targets of bsguest are $targets, none on a Pinned card"
agent-device press 'label="Cancel Move"' --settle >/dev/null || fail "no Cancel Move"
agent-device wait absent 'label="Cancel Move"' 3000 >/dev/null || fail "Cancel did not end the move"
menu "Session bsextra" "Mark as Unread|Rename Session…|Move to Topic…|Pin|Bench|Move|Kill Session…" "Move>Move…" "Move Up|Move Down|Move…"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of bsextra did not start"
reveal "Move above bsplace" || fail "no Move above bsplace target"
agent-device press 'label="Move above bsplace"' --settle >/dev/null || fail "no Move above bsplace"
expect "bspin TopA | bsextra bsplace bsguest | TopB"

echo "== A tap on a live Board Session above the Bench line opens it"
reveal "Session bsplace" || fail "no card bsplace"
agent-device press 'label="Session bsplace"' --settle >/dev/null
attaches "bsplace" "bsplace"
BEFORE=$(mac_listing)
echo "Mac before the restart: $BEFORE"

echo "== Restart the sandbox's tmux server"
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
restart_tmux
DORMANT=$(python3 -c 'import sys; print(" ".join(w if w == "|" else w + "~" for w in sys.argv[1].split()))' "$BEFORE")
expect_mac "$DORMANT"
echo "Mac after the restart: $(mac_listing)"
open_host_screen "Session bspin"
expect "$DORMANT"
for name in bspin bsplace bsguest bsextra; do dormant_mark yes "Session $name"; done
echo "ok: the row of each Dormant Board Session says Dormant"
scroll_to top
scroll_to bottom

echo "== Dormant Board Sessions: menus and moves"
menu "Session bspin" "Reopen|Start Fresh|Unpin|Move" "Move>Move…" "Move Up|Move Down|Move…"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of bspin did not start"
targets=$(move_targets)
[ "$targets" = "Move below TopA" ] || fail "the targets of Pinned bspin are '$targets', not only Move below TopA"
echo "ok: Pinned bspin moves only among the Pinned cards: $targets"
agent-device press 'label="Move below TopA"' --settle >/dev/null || fail "no Move below TopA"
expect "TopA~ bspin~ | bsextra~ bsplace~ bsguest~ | TopB~"
reveal "Topic TopA" || fail "no card TopA"
agent-device longpress 'label="Topic TopA"' 1000 --settle >/dev/null
agent-device wait 'role=button label="Move"' 5000 >/dev/null || fail "no Move in the menu of TopA"
wait_until 5 "the menu of TopA reads with Move" menu_lists "Move" || fail "the menu of TopA never read with Move"
items=$(menu_items)
[ "$items" = "Reopen|Start Fresh|Mark as Unread|Edit Topic…|Add a Session…|Unpin|Move|Settle…|Forget…" ] || fail "the menu of Pinned Dormant TopA is '$items'"
echo "ok: the menu of Pinned Dormant TopA is $items: Edit Topic… and Add a Session… on a Dormant Topic, and no Bench"
press_in_move "Move…" "Move Up|Move Down|Move…"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of TopA did not start"
reveal "Move below bspin" || fail "no Move below bspin target"
agent-device press 'label="Move below bspin"' --settle >/dev/null || fail "no Move below bspin"
expect "bspin~ TopA~ | bsextra~ bsplace~ bsguest~ | TopB~"

echo "== Bench a Dormant Board Session above the Bench line: it leaves the Board"
menu "Session bsguest" "Reopen|Start Fresh|Pin|Bench|Move" "Bench"
expect "bspin~ TopA~ | bsextra~ bsplace~ | TopB~"
tmux has-session -t '=bsguest' 2>/dev/null && fail "Bench of a Dormant Board Session made a Session"
echo "ok: bsguest is gone from the Board, and tmux has no Session bsguest"

echo "== Tap a Dormant card above the Bench line: Cancel, then Reopen"
menu "Session bsextra" "Reopen|Start Fresh|Pin|Bench|Move" "Move>Move…" "Move Up|Move Down|Move…"
agent-device press 'label="Cancel Move"' --settle >/dev/null || fail "no Cancel Move"
agent-device wait absent 'label="Cancel Move"' 3000 >/dev/null || fail "Cancel did not end the move"
wake_by_tap bsextra Cancel
agent-device wait absent 'label="Start Fresh" hittable=true' 5000 >/dev/null 2>&1 || fail "Cancel did not close the sheet of bsextra"
# absence: no Terminal opens after Cancel
sleep 2
agent-device is exists 'id="pane-command"' >/dev/null 2>&1 && fail "Cancel opened a Terminal"
expect "bspin~ TopA~ | bsextra~ bsplace~ | TopB~"
echo "ok: Cancel wakes nothing"
wake_by_tap bsextra Reopen
attaches "Reopen of bsextra" "bsextra"
expect "bspin~ TopA~ | bsextra bsplace~ | TopB~"
tmux has-session -t '=bsextra' || fail "tmux has no Session bsextra"
dormant_mark no "Session bsextra"
echo "ok: the sandbox's tmux server has bsextra again, and its row does not say Dormant"

echo "== Tap a Dormant Pinned card: Start Fresh"
wake_by_tap bspin "Start Fresh"
attaches "Start Fresh of bspin" "bspin"
expect "bspin TopA~ | bsextra bsplace~ | TopB~"
[ "$(windows_of bspin)" = 1 ] || fail "Start Fresh of bspin made $(windows_of bspin) Windows, not one"
echo "ok: Start Fresh made bspin again with one Window"

echo "== Reopen a Dormant Board Session above the Bench line from its menu: a live one shows there"
menu "Session bsplace" "Reopen|Start Fresh|Pin|Bench|Move" "Reopen"
expect "bspin TopA~ | bsextra bsplace | TopB~"
tmux has-session -t '=bsplace' || fail "tmux has no Session bsplace"
menu "Session bsplace" "Mark as Unread|Rename Session…|Move to Topic…|Pin|Bench|Move|Kill Session…" "Move>Move…" "Move Up|Move Down|Move…"
agent-device press 'label="Cancel Move"' --settle >/dev/null || fail "no Cancel Move"
agent-device wait absent 'label="Cancel Move"' 3000 >/dev/null || fail "Cancel did not end the move"
echo "ok: live bsplace shows above the Bench line, with the menu of a live card"

echo "== Unpin puts the card last above the Bench line"
menu "Session bspin" "Mark as Unread|Rename Session…|Move to Topic…|Unpin|Move|Kill Session…" "Unpin"
expect "TopA~ | bsextra bsplace bspin | TopB~"

echo "== Bench a live Board Session: it leaves the Board and stays a Session"
menu "Session bspin" "Mark as Unread|Rename Session…|Move to Topic…|Pin|Bench|Move|Kill Session…" "Bench"
expect_mac "TopA~ | bsextra bsplace | TopB~"
# The app is still attached to bspin, which is now in No Topic: the Bench
# shows it as the Attach's peek, above the Benched cards.
want_screen="$(as_screen "TopA~ | bsextra bsplace |") bspin TopB"
wait_until 60 "the screen with bspin as the Bench peek" screen_is "$want_screen" 2>/dev/null \
  || fail "the screen shows '$(screen_order)', not '$want_screen'"
echo "ok: TopA~ | bsextra bsplace | TopB~, and the attached bspin shows as the Bench peek"
tmux has-session -t '=bspin' || fail "Bench of a live Board Session stopped its Session"
echo "ok: bspin left the Board and its Session runs"

echo "== A Trade that sends a live Board Session below the Bench line takes it off the Board"
new_board_session bstrade
expect_mac "TopA~ | bsextra bsplace bstrade | TopB~"
scroll_to top
menu "Session bstrade" "Mark as Unread|Rename Session…|Move to Topic…|Pin|Bench|Move|Kill Session…" "Move>Move…" "Move Up|Move Down|Move…"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of bstrade did not start"
reveal "Trade TopB" || fail "no Trade TopB target"
agent-device press 'label="Trade TopB"' --settle >/dev/null || fail "no Trade TopB"
expect_mac "TopA~ | bsextra bsplace TopB~ |"
tmux has-session -t '=bstrade' || fail "the Trade stopped the Session of bstrade"
echo "ok: the Trade put TopB above the Bench line, and bstrade left the Board but its Session runs"

# Rename Session… and Kill Session… on a live Board Session's card go to the
# name sheet and ask first, then reach tmux as from the Sessions tab: Jest
# proves the card's menu (src/components/host-screen-live.test.tsx), and
# e2e/session-window-actions.sh proves the round trip to tmux.

echo "== Move to Topic… from the Terminal's Session menu: the Attach holds the new Topic"
new_board_session bsmove
reveal "Session bsmove" || fail "no card bsmove"
agent-device press 'label="Session bsmove"' --settle >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "bsmove did not attach"
# A press on Options while the Terminal slides in is lost.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Options"' >/dev/null
agent-device wait 'label="Session" role=button' 8000 >/dev/null || fail "Options has no Session menu on a Board Session"
agent-device press 'label="Session" role=button' >/dev/null
agent-device wait 'label="Move to Topic…" role=button' 8000 >/dev/null || fail "the Session menu has no Move to Topic…"
agent-device press 'label="Move to Topic…" role=button' >/dev/null
agent-device wait 'label="New Topic…"' 8000 >/dev/null || fail "the Move to Topic sheet did not open"
agent-device press 'label="New Topic…"' --settle >/dev/null
agent-device wait 'label="Topic title" editable=true' 8000 >/dev/null || fail "New Topic… asked for no title"
agent-device fill 'label="Topic title" editable=true' "Moved" >/dev/null || fail "could not type the title"
# A press while the keyboard lifts the sheet lands on a key, not on Create.
agent-device wait stable 500 8000 >/dev/null
agent-device press 'label="Create"' --settle >/dev/null || fail "no Create"
moved_topic() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["bench_line_board"]
labels = {c["topic"]["id"]: c["topic"]["label"] for c in e["pinned"] + u["above"] + u["below"] if c["kind"] == "topic"}
print(next((labels.get(s["topic"], "none") for s in e["sessions"] if s["name"].startswith("bsmove")), "gone"))'
}
moved_to() { [ "$(moved_topic)" = "$1" ]; }
wait_until 10 "bsmove in the Topic Moved" moved_to Moved 2>/dev/null || fail "the Mac has bsmove in '$(moved_topic)', not in Moved"
agent-device wait 'id="topic-title"' 15000 >/dev/null || fail "the Terminal does not show the Topic bsmove moved into"
echo "ok: bsmove is in the new Topic Moved, and the Terminal shows the Topic"
agent-device back >/dev/null 2>&1

scroll_to top
agent-device close >/dev/null 2>&1
echo "PASS"
