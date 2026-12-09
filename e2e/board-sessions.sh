#!/bin/bash
# e2e: journey:board
# e2e proves: `src/app/hosts/*` `src/app/move-to-topic.tsx` `src/topics/move-to-topic.ts` `src/topics/session-action.ts` `src/topics/board-card.ts` `src/domain/host-screen-move.ts` `src/hooks/use-card-writes.ts`
#
# Runs the Board Session cards on the Host Screen against a sandboxed Muxify on
# this Mac, the dev Host (see e2e/sandbox.sh): one move of a card by a drawn
# target, a tap on a live card, the cards after a restart of tmux, the tap
# on a Dormant card with its native action sheet, and Move to Topic from the
# Terminal's Session menu. It keeps one write of the Board Sessions as the
# smoke check of the whole path to the Mac, and checks that the Host Screen
# shows the Mac's order after it.
#
# The other Board writes (move, trade, pin, unpin, bench, settle, forget and
# wake, on a Topic card or a Board Session card, live or Dormant) are proven
# against the fake and a real Host Server by the contract of
# src/test-support/host-server-contract.ts. The menus are proven by Jest
# (src/topics/card-menu.test.ts, src/components/host-screen-live.test.tsx),
# and the native menu and the Cancel of a move by e2e/topic-actions.sh and
# e2e/go-to.sh.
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
  agent-device press 'label="Bench"' >/dev/null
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

# Long-presses card $1, and chooses Move, then Move… in its submenu: the card is now in a move.
start_move() {
  reveal "$1" || fail "no card $1"
  agent-device longpress "label=\"$1\"" 1000 >/dev/null
  agent-device wait 'role=button label="Move"' 5000 >/dev/null || fail "no Move in the menu of $1"
  agent-device press 'role=button label="Move"' >/dev/null || fail "no Move in the open menu"
  agent-device wait 'role=button label="Move…"' 5000 >/dev/null || fail "no Move… in the Move menu of $1"
  agent-device press 'role=button label="Move…"' --settle >/dev/null
  agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of $1 did not start"
}

# Whether the card $1 shows above the card $2 on the screen.
above_on_screen() {
  python3 -c 'import sys; c = sys.argv[1].split("\n"); sys.exit(not (sys.argv[2] in c and sys.argv[3] in c and c.index(sys.argv[2]) < c.index(sys.argv[3])))' "$(cards_on_screen)" "$1" "$2"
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

# Taps Dormant card $1, and checks that its native action sheet asks Reopen. Then presses $2.
# The other buttons of the sheet are proven by Jest (src/hooks/use-host-entry.test.tsx).
wake_by_tap() {
  reveal "Session $1" || fail "no card $1"
  agent-device press "label=\"Session $1\"" >/dev/null
  agent-device wait 'role=button label="Reopen" hittable=true' 8000 >/dev/null || fail "a tap on Dormant $1 gave no Reopen"
  echo "ok: a tap on Dormant $1 asks Reopen"
  agent-device press "role=button label=\"$2\" hittable=true" --settle >/dev/null || fail "no $2 in the sheet of $1"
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

echo "== The Board draws the Mac's order"
open_host_screen "Session bspin"
expect "TopA bspin | bsplace bsguest bsextra | TopB"
scroll_to top

echo "== A move of a Board Session card to a drawn target reaches the Mac"
# The one device write of the Board Sessions. The others are in the contract of
# the Host Server (src/test-support/host-server-contract.ts).
start_move "Session bsextra"
reveal "Move above bsplace" || fail "no Move above bsplace target"
agent-device press 'label="Move above bsplace"' --settle >/dev/null || fail "no Move above bsplace"
expect_mac "TopA bspin | bsextra bsplace bsguest | TopB"
# The screen draws the move before the next step taps a card.
agent-device wait absent 'label="Cancel Move"' 8000 >/dev/null || fail "the move of bsextra did not end"
scroll_to top
wait_until 20 "bsextra above bsplace on the screen" above_on_screen bsextra bsplace 2>/dev/null \
  || fail "the screen shows '$(cards_on_screen | paste -sd ' ' -)', not bsextra above bsplace"
echo "ok: bsextra is above bsplace on the screen"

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
dormant_mark yes "Session bsextra"
echo "ok: the row of a Dormant Board Session says Dormant"

echo "== Tap a Dormant card above the Bench line: Reopen"
wake_by_tap bsextra Reopen
attaches "Reopen of bsextra" "bsextra"
expect_mac "TopA~ bspin~ | bsextra bsplace~ bsguest~ | TopB~"
tmux has-session -t '=bsextra' || fail "tmux has no Session bsextra"
echo "ok: the sandbox's tmux server has bsextra again"

# Rename Session… and Kill Session… on a live Board Session's card go to the
# name sheet and ask first, then reach tmux as from the Sessions tab: Jest
# proves the card's menu (src/components/host-screen-live.test.tsx), and
# e2e/session-window-actions.sh proves the round trip to tmux.

echo "== Move to Topic… from the Terminal's Session menu: the Attach holds the new Topic"
new_board_session bsmove
reveal "Session bsmove" || fail "no card bsmove"
agent-device press 'label="Session bsmove"' >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "bsmove did not attach"
# A press on Options while the Terminal slides in is lost.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Options"' >/dev/null
agent-device wait 'label="Session" role=button' 8000 >/dev/null || fail "Options has no Session menu on a Board Session"
agent-device press 'label="Session" role=button' >/dev/null
agent-device wait 'label="Move to Topic…" role=button' 8000 >/dev/null || fail "the Session menu has no Move to Topic…"
agent-device press 'label="Move to Topic…" role=button' >/dev/null
agent-device wait 'label="New Topic…"' 8000 >/dev/null || fail "the Move to Topic sheet did not open"
agent-device press 'label="New Topic…"' >/dev/null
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
