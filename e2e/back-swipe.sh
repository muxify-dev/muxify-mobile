#!/bin/bash
# e2e: gesture:swipe
# e2e proves: `src/navigation/back-swipe.ts` `src/navigation/use-back-swipe.ts` `src/lib/pan-axis.ts` `src/hooks/use-pane-swipe.ts` `src/components/tab-swipe.tsx` `src/lib/tab-swipe.ts`
#
# The back swipe: only the left edge goes back. See ADR 0034.
#
# What this proves, against the sandbox's Session 0:
#
#   1  on the Terminal Screen, a drag right from the left edge goes back to
#      Home and changes no Pane
#   2  on the Terminal Screen with a Selection open, a drag from the edge
#      does not go back
#   3  in a Pane whose program listens for the mouse, a drag from the edge
#      goes back, and the program gets nothing
#   4  on Home, which is the root, no drag right goes anywhere: from the
#      left edge or the middle, on the list or on the view control. A tap
#      on ＋ still works after them. A sideways drag on the Board | Sessions
#      control or on the bar at the bottom changes the view, and one on the
#      list does not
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

on_home() { home_on_top; }

fail() { echo "FAIL: $1"; exit 1; }

# host_screen_open relaunches the app on Home's Sessions view.
attach_from_sessions_tab() {
  host_screen_open "${DEVICE_ARGS[@]}"
  session_open "$SESSION" "${DEVICE_ARGS[@]}"
  agent-device wait 'label="Open Terminal chooser" enabled=true' 20000 >/dev/null 2>&1 \
    || fail "never reached Connected"
  agent-device wait 'role="text-view" editable=true' 20000 >/dev/null 2>&1 \
    || fail "the Surface never became ready for input"
}

# A drag while the screen still moves, after a push, a pop or a change of
# Pane, can be lost, so the screen stands still first.
drag() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device gesture pan "$1" "$2" "$3" "$4" "${5:-300}" >/dev/null 2>&1
}

on_terminal() { agent-device is exists 'label="Open Terminal chooser"' >/dev/null 2>&1; }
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
wait_until 8 "Home on top" on_home || fail "a drag from the left edge did not leave the Terminal Screen for Home"
# The drag is over once Home is on top, so the Pane reads at once.
window_is "0 1" || fail "a drag from the left edge: the Window is at '$(window_now)', not '0 1'"
echo "     Home is on top, and the Pane did not change"

echo "2/5  with a Selection open, a drag from the edge does not go back"
# Step 1 went back to Home.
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
wait_until 8 "Home on top" on_home \
  || fail "a drag from the edge on the mouse layer did not leave the Terminal Screen for Home"
# The drag is over once Home is on top, so the Pane reads at once.
window_is "0 1" || fail "a drag from the edge on the mouse layer: the Window is at '$(window_now)', not '0 1'"
[ "$(on_host "tmux capture-pane -p -t '$PANE'" | grep -c '\[<')" = 0 ] \
  || fail "the program got mouse events from the back swipe"
echo "     Home is on top, and the program got nothing"

echo "4/5  on Home, no drag right goes anywhere"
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
host_screen_open "${DEVICE_ARGS[@]}"
wait_until 8 "Home on top" on_home || fail "the relaunch did not open on Home"
read -r _ CONTROL_Y < <(centre SegmentedControl)
[ -n "${CONTROL_Y:-}" ] || fail "no view control on Home"
drag 2 "$CONTROL_Y" 220 0
stays on_home || fail "a drag right from the left edge on the view control left Home"
drag 150 500 220 0
stays on_home || fail "a drag right from the middle of the list left Home"
drag 2 500 220 0
stays on_home || fail "a drag right from the left edge on the list left Home"
agent-device press 'role=button label="New"' >/dev/null 2>&1
agent-device wait 'label="New Topic"' 3000 >/dev/null 2>&1 || fail "a tap on ＋ did not open its menu"
agent-device press 200 450 >/dev/null 2>&1
agent-device wait absent 'label="New Topic"' 3000 >/dev/null 2>&1 || fail "the ＋ menu did not close"
echo "     on Home no drag went anywhere, and ＋ took its tap"
# Home's own tab swipe: the control and the bar change its view, the list does not.
read -r _ BAR_Y < <(centre SearchField)
[ -n "${BAR_Y:-}" ] || fail "no Go to field on Home"
home_view_is() { agent-device snapshot -i 2>/dev/null | grep -q "\"$1\" \[selected\]"; }
expect_home_view() { wait_until 8 "Home on $1" home_view_is "$1" || fail "$2: Home is not on $1"; }
agent-device press 'label="Board"' >/dev/null 2>&1
expect_home_view Board "a tap on Board"
drag 280 "$CONTROL_Y" -200 0
expect_home_view Sessions "a drag left on Home's view control (y $CONTROL_Y)"
agent-device wait stable 500 8000 >/dev/null 2>&1
on_home || fail "a drag on Home's view control left Home"
drag 100 "$BAR_Y" 200 0
expect_home_view Board "a drag right on Home's bar (y $BAR_Y)"
drag 280 "$BAR_Y" -200 0
expect_home_view Sessions "a drag left on Home's bar (y $BAR_Y)"
agent-device wait stable 500 8000 >/dev/null 2>&1
drag 300 400 -200 0
stays on_home || fail "a drag left on Home's list left Home"
home_view_is Sessions || fail "a drag left on Home's list changed its view"
echo "     on Home the control and the bar change the view, the list keeps its touches"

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
# Home is under the Web View, also when the Session opened straight on its Tab.
below_web_view() { on_home; }
on_web_view() { agent-device is exists 'id="web-view-title"' >/dev/null 2>&1; }
# Opens the page at $1, the Tab at index $2, from Session 0. The Session may
# open on its Window's active Tab, or on the Terminal Screen, whose Title
# Sheet then opens the Tab.
open_page() {
  stored-tabs "$WINDOW_ID" "$2" "$NARROW" "$WIDE" || fail "could not store the Tabs of $WINDOW_ID"
  host_screen_open "${DEVICE_ARGS[@]}"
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
wait_until 8 "Home on top" below_web_view || fail "a drag from the edge on a scrolled wide page did not go back"
open_page "$NARROW" 0
drag 60 500 250 0
stays on_web_view || fail "a drag right from x = 60 on a narrow page left the Web View"
drag 2 500 220 0
wait_until 8 "Home on top" below_web_view || fail "a drag from the edge on a narrow page did not go back"
echo "     the middle stayed on both pages, the wide page scrolled, the edge went back"

echo "PASS"
