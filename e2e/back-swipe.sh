#!/bin/bash
# e2e: gesture:swipe
# e2e proves: `src/navigation/back-swipe.ts` `src/navigation/use-back-swipe.ts` `src/components/tab-swipe.tsx` `src/lib/tab-swipe.ts` `src/lib/pan-axis.ts` `src/hooks/use-pane-swipe.ts` `modules/tab-swipe/*`
#
# The back swipe: only the left edge goes back. See ADR 0034.
#
# What this proves, against the sandbox's Session 0:
#
#   1  on the Terminal Screen, a drag right from the left edge goes back to
#      the Host Screen and changes no Pane
#   2  on the Terminal Screen with a Selection open, a drag from the edge
#      does not go back
#   3  in a Pane whose program listens for the mouse, a drag from the edge
#      goes back, and the program gets nothing
#   4  on the Host Screen (a Back from a Terminal Screen lands on it; Home has
#      no tab swipe and no bar), a sideways drag on the tab control or on the bar
#      at the bottom changes the tab, one on a row does not, a tap on ＋
#      still works, a drag right from the middle of the list does not go
#      back, and a drag from the edge on the list and on the tab control
#      goes back to Home. On Home, a drag from the left edge stays on Home
#   5  on the Web View, a drag right from the middle of a page does not go
#      back, also on a page as narrow as the screen, which has no sideways
#      scroll to take the drag. A page wider than the screen scrolls
#      sideways. A drag from the edge goes back from both pages
#
# A drag right from outside the edge band is a Pane Swipe: pane-swipes.sh
# proves it. The stack rule on Settings is in src/navigation/back-swipe.test.ts.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Which screen is on top comes from the Header, and the
# active Pane from tmux.
#
# The pages of step 7 are served at this Mac's Tailscale address, as in
# browser-tabs.sh.
#
# Requires a configured .env.local, a booted simulator and Tailscale up on this Mac.
# Usage:  bash e2e/back-swipe.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
SESSION=0
WINDOW="$SESSION:0"
PANE="$WINDOW.0"
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || DEVICE_ARGS=(--udid "$MUXIFY_E2E_DEVICE")

on_host() { sh -c "$*" 2>/dev/null; }

SETTINGS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-settings.json"
# The tab the Host Screen remembers for the dev Host, which is the one on show.
tab_now() {
  python3 -c "import json, sys; print(*json.load(open(sys.argv[1])).get('hostScreenTabs', {}).values())" "$SETTINGS"
}
tab_is() { [ "$(tab_now)" = "$1" ]; }
expect_tab() {
  wait_until 8 "the Host Screen on $1" tab_is "$1" || fail "$2: the Host Screen is on '$(tab_now)', not '$1'"
}
# For a drag that must change no tab: nothing shows that the drag is over.
keeps_tab() {
  # absence: no change of tab comes from the drag
  sleep 1.5
  tab_is "$1" || fail "$2: the Host Screen is on '$(tab_now)', not '$1'"
}
on_home() { home_on_top; }

fail() { echo "FAIL: $1"; exit 1; }

# Step 4 left the Host Screen on Board, and it keeps the tab, so the Sessions
# tab is pressed first.
attach_from_sessions_tab() {
  host_screen_open "${DEVICE_ARGS[@]}"
  agent-device press 'label="Sessions"' >/dev/null 2>&1
  session_open "$SESSION" "${DEVICE_ARGS[@]}"
  agent-device wait 'label="Open Terminal chooser" enabled=true' 20000 >/dev/null 2>&1 \
    || fail "never reached Connected"
  agent-device wait 'role="text-view" editable=true' 20000 >/dev/null 2>&1 \
    || fail "the Surface never became ready for input"
}

# From Home to the Host Screen, over Session 0's Terminal Screen that a Back
# leaves: Home has no tab swipe and no bar, so step 4 needs the Host Screen.
host_screen_via_terminal() {
  host_screen_open "${DEVICE_ARGS[@]}"
  session_open "$SESSION" "${DEVICE_ARGS[@]}"
  back_to_host
}

# A drag while the screen still moves, after a push, a pop or a change of
# Pane, can be lost, so the screen stands still first.
drag() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device gesture pan "$1" "$2" "$3" "$4" "${5:-300}" >/dev/null 2>&1
}

on_terminal() { agent-device is exists 'label="Open Terminal chooser"' >/dev/null 2>&1; }
on_host_screen() { agent-device is exists 'label="Host Options"' >/dev/null 2>&1 && ! on_terminal; }
# For a drag that must not go back: nothing shows that the drag is over.
stays() {
  # absence: no pop comes from the drag
  sleep 1.5
  "$1"
}

window_now() { on_host "tmux display-message -p -t '$WINDOW' '#{pane_index} #{window_zoomed_flag}'"; }
window_is() { [ "$(window_now)" = "$1" ]; }
expect_window() {
  wait_until 8 "the Window at $1" window_is "$1" || fail "$2: the Window is at '$(window_now)', not '$1'"
}
# The Pane's program, and whether it asks for the mouse.
runs() { [ "$(on_host "tmux display-message -p -t '$PANE' '#{pane_current_command}'")" = "$1" ]; }
mouse_flag_is() { [ "$(on_host "tmux display-message -p -t '$PANE' '#{mouse_any_flag}'")" = "$1" ]; }

on_host "tmux send-keys -t '$PANE' 'echo hello world' Enter; \
    tmux split-window -h -t '$PANE'; \
    tmux select-pane -t '$PANE'"

echo "1/5  on the Terminal Screen, a drag from the left edge goes back"
attach_from_sessions_tab
expect_window "0 1" "after the Attach"
drag 2 400 220 0
wait_until 8 "the Host Screen on top" on_host_screen || fail "a drag from the left edge did not leave the Terminal Screen"
# The drag is over once the Host Screen is on top, so the Pane reads at once.
window_is "0 1" || fail "a drag from the left edge: the Window is at '$(window_now)', not '0 1'"
echo "     the Host Screen is on top, and the Pane did not change"

echo "2/5  with a Selection open, a drag from the edge does not go back"
# Step 1 went back to the Host Screen.
attach_from_sessions_tab
expect_window "0 1" "after the second Attach"
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device longpress 30 140 800 >/dev/null 2>&1
agent-device wait 'label="Copy"' 5000 >/dev/null 2>&1 || fail "the long press opened no Selection"
drag 2 400 220 0
stays on_terminal || fail "a drag from the edge with a Selection open left the Terminal Screen"
echo "     the Terminal Screen stayed"

echo "3/5  in a Pane that listens for the mouse, a drag from the edge goes back"
# `cat -v` echoes the SGR of every mouse event it is sent. See pane-swipes.sh.
# The Terminal Screen of step 2 stays: a tap ends its Selection, and the
# Pane asks for the mouse live, as in pane-swipes.sh step 6.
agent-device press 100 150 >/dev/null 2>&1
agent-device wait absent 'label="Copy"' 3000 >/dev/null 2>&1 || fail "a tap did not close the Selection"
on_host "tmux send-keys -t '$PANE' 'clear; printf \"\\033[?1049h\\033[?1000h\\033[?1006h\"; cat -v' Enter"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start"
on_host "tmux send-keys -t '$PANE' 'x'"
wait_until 5 "the Pane to ask for the mouse" mouse_flag_is 1 || fail "the Pane never asked for the mouse"
agent-device wait 'id="mouse-layer"' 5000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
drag 2 400 220 0
wait_until 8 "the Host Screen on top" on_host_screen \
  || fail "a drag from the edge on the mouse layer did not leave the Terminal Screen"
# The drag is over once the Host Screen is on top, so the Pane reads at once.
window_is "0 1" || fail "a drag from the edge on the mouse layer: the Window is at '$(window_now)', not '0 1'"
[ "$(on_host "tmux capture-pane -p -t '$PANE'" | grep -c '\[<')" = 0 ] \
  || fail "the program got mouse events from the back swipe"
echo "     the Host Screen is on top, and the program got nothing"

echo "4/5  on the Host Screen, the tab control and the bar change the tab, and only the edge goes back"
# The centre of the first node of type $1, as "x y". The type, not the label:
# the XCTest snapshot gives a container the label of its first child, so the
# label "Go to" is on three containers before the field.
centre() {
  agent-device snapshot --json 2>/dev/null | python3 -c "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n.get('type') == sys.argv[1]:
        r = n['rect']; print(round(r['x'] + r['width'] / 2), round(r['y'] + r['height'] / 2)); break
" "$1"
}
host_screen_via_terminal
expect_tab sessions "after the Host Screen opened"
read -r _ CONTROL_Y < <(centre SegmentedControl)
read -r _ BAR_Y < <(centre SearchField)
[ -n "${CONTROL_Y:-}" ] && [ -n "${BAR_Y:-}" ] || fail "no tab control or Go to field on the Host Screen"
drag 100 "$CONTROL_Y" 200 0
expect_tab board "a drag right on the tab control (y $CONTROL_Y) on Sessions"
# A pop that the drag began would be over once the screen stands still.
agent-device wait stable 500 8000 >/dev/null 2>&1
on_host_screen || fail "a drag right on the tab control left the Host Screen"
drag 280 "$BAR_Y" -200 0
expect_tab sessions "a drag left on the Go to field (y $BAR_Y) on Board"
agent-device press 'label="Board"' >/dev/null 2>&1
expect_tab board "a tap on Board"
board_row() { [ -n "$(centre Cell)" ]; }
wait_until 8 "a row on Board" board_row || fail "no row on Board"
# The row is read by where it is, so the tab must stand still first.
agent-device wait stable 500 8000 >/dev/null 2>&1
read -r _ ROW_Y < <(centre Cell)
[ -n "${ROW_Y:-}" ] || fail "no row on Board"
drag 300 "$ROW_Y" -200 0
keeps_tab board "a drag left on a row on Board"
agent-device press 'role=button label="New"' >/dev/null 2>&1
agent-device wait 'label="New Topic"' 3000 >/dev/null 2>&1 || fail "a tap on ＋ did not open its menu"
agent-device press 200 450 >/dev/null 2>&1
agent-device wait absent 'label="New Topic"' 3000 >/dev/null 2>&1 || fail "the ＋ menu did not close"
expect_tab board "after ＋"
drag 150 500 220 0
stays on_host_screen || fail "a drag right from the middle of the list left the Host Screen"
tab_is board || fail "a drag right from the middle of the list: the Host Screen is on '$(tab_now)', not 'board'"
drag 2 500 220 0
wait_until 8 "Home on top" on_home || fail "a drag right from the left edge on the list did not go back to Home"
host_screen_via_terminal
drag 2 "$CONTROL_Y" 220 0
wait_until 8 "Home on top" on_home || fail "a drag right from the left edge on the tab control did not go back to Home"
# Home is the root: a drag from its edge, and one on its view control, change nothing.
agent-device wait stable 500 8000 >/dev/null 2>&1
drag 2 "$CONTROL_Y" 220 0
stays on_home || fail "a drag from the left edge on Home left Home"
echo "     on Home the edge goes nowhere"
echo "     the control and the bar changed the tab, the row, the list and the tap kept theirs, the edge went back"

echo "5/5  on the Web View, a drag right from the middle stays on the page, and the edge goes back"
ADDRESS=$(tailscale ip -4 2>/dev/null | head -1)
[ -n "$ADDRESS" ] || fail "this Mac has no Tailscale address: start Tailscale"
PORT=$(python3 -c 'import socket, sys; s = socket.socket(); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$ADDRESS")
mkdir -p "$MUXIFY_E2E_ROOT/www"
# The page says where it is scrolled to in a line that stays in view.
cat >"$MUXIFY_E2E_ROOT/www/page.html" <<'HTML'
<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<p id="at" style="position:fixed;top:40px;left:40px;margin:0">at 0</p>
<div id="wide" style="height:2000px"></div>
<script>
  if (location.search === '?wide') document.getElementById('wide').style.width = '3000px';
  addEventListener('scroll', () => { document.getElementById('at').textContent = scrollX > 0 ? 'moved' : 'at 0'; });
</script>
HTML
python3 -m http.server "$PORT" --bind "$ADDRESS" --directory "$MUXIFY_E2E_ROOT/www" >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
NARROW="http://$ADDRESS:$PORT/page.html?narrow"
WIDE="http://$ADDRESS:$PORT/page.html?wide"
WINDOW_ID=$(on_host "tmux display-message -p -t '$WINDOW' '#{window_id}'")
# A Session that opens straight on its Tab has no Host Screen under the Web View
# yet (terminal.tsx adds it only to a Terminal Screen), so a Back from the page
# lands on Home; one that opened on the Terminal Screen lands on the Host Screen.
below_web_view() { on_host_screen || on_home; }
on_web_view() { agent-device is exists 'id="web-view-title"' >/dev/null 2>&1; }
# Opens the page at $1, the Tab at index $2, from Session 0. The Session may
# open on its Window's active Tab, or on the Terminal Screen, whose Title
# Sheet then opens the Tab.
open_page() {
  stored-tabs "$WINDOW_ID" "$2" "$NARROW" "$WIDE" || fail "could not store the Tabs of $WINDOW_ID"
  host_screen_open "${DEVICE_ARGS[@]}"
  # Step 4 left the Host Screen on Board, and it keeps the tab.
  agent-device press 'label="Sessions"' >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  agent-device wait 'label="Open Terminal chooser" enabled=true' 20000 >/dev/null 2>&1 || fail "never reached Connected"
  # The Session opens straight on its Tab or on the Terminal Screen. Either
  # way the push is over once the screen stands still.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  if ! agent-device is exists "text=\"$1\"" >/dev/null 2>&1; then
    agent-device press 'label="Open Terminal chooser"' >/dev/null 2>&1
    # The Title Sheet lists a Tab by its address, with no scheme.
    agent-device wait "label=\"Tab ${1#http://}\"" 15000 >/dev/null 2>&1 || fail "the Title Sheet does not list $1"
    # A press on a sheet that still moves lands nowhere.
    agent-device wait stable 500 8000 >/dev/null 2>&1
    agent-device press "label=\"Tab ${1#http://}\"" >/dev/null 2>&1
  fi
  agent-device wait 'text="at 0"' 20000 >/dev/null 2>&1 || fail "the Web View did not show $1"
  on_web_view || fail "$1 did not open in the Web View"
}
# The wide page first: a page that Back keeps alive stops the next page
# from scrolling (a known issue of the Live Pages).
open_page "$WIDE" 1
drag 300 500 -200 0
agent-device wait 'text="moved"' 5000 >/dev/null 2>&1 || fail "a drag left on a wide page did not scroll it"
drag 150 500 220 0
agent-device wait 'text="at 0"' 5000 >/dev/null 2>&1 || fail "a drag right on a wide page did not scroll it back"
# A pop that the drag began would be over once the screen stands still.
agent-device wait stable 500 8000 >/dev/null 2>&1
on_web_view || fail "a drag right from the middle of a wide page left the Web View"
drag 300 500 -200 0
agent-device wait 'text="moved"' 5000 >/dev/null 2>&1 || fail "a second drag left on a wide page did not scroll it"
drag 2 500 220 0
wait_until 8 "Home or the Host Screen on top" below_web_view || fail "a drag from the edge on a scrolled wide page did not go back"
open_page "$NARROW" 0
drag 60 500 250 0
stays on_web_view || fail "a drag right from x = 60 on a narrow page left the Web View"
drag 2 500 220 0
wait_until 8 "Home or the Host Screen on top" below_web_view || fail "a drag from the edge on a narrow page did not go back"
echo "     the middle stayed on both pages, the wide page scrolled, the edge went back"

echo "PASS"
