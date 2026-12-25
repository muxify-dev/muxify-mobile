#!/bin/bash
# e2e: gesture:swipe
# e2e proves: `src/hooks/use-pane-swipe.ts` `src/tmux/pane-swipe.ts` `src/tmux/pane-swipe-state.ts` `src/tmux/pane-layout.ts` `src/components/layout-map.tsx` `src/hooks/use-pane-switch-flash.ts` `src/components/trackpad-scroll.tsx` `src/lib/pan-axis.ts` `src/navigation/back-swipe.ts` `src/lib/mouse-wheel.ts` `src/lib/trackpad-gesture.ts` `modules/trackpad-scroll/*` `src/components/picker-sheet.tsx` `src/components/options-sheet.tsx` `src/lib/options-table.ts` `src/tmux/topology.ts` `src/tmux/pane-topology.ts`
#
# Pane swipes and the Layout map on the Terminal Screen.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a Window with one Pane shows no Layout map
#   2  a swipe left goes to the next Pane and a swipe right to the previous
#      one, past either end too, and the Window stays zoomed
#   3  the Layout map names the active Pane, and a tap on it opens the Panes
#      picker
#   4  a slow sideways drag short of a quarter of the Surface's width and a
#      diagonal drag change no Pane, and a slow drag past the quarter and a
#      short flick each change it
#   5  a vertical drag still moves the Scrollback, and a swipe moves none
#   6  in a Pane whose program listens for the mouse, a swipe either way
#      changes the Pane and the program gets nothing, a vertical drag is
#      still the wheel, and the mouse layer does not follow to the next Pane
#   7  in a Window that is not zoomed, a swipe changes the Pane from the
#      active Pane and from another one, and the Window stays as it is
#   8  a press that drifts a little, sideways or down, opens a Selection and
#      is neither a swipe nor a scroll (ADR 0035)
#   9  with "Hide the Panes picker" on, there is no Layout map at the Attach, a
#      swipe shows it for a moment with the new Pane, and a tap where it is
#      opens no Panes picker (ADR 0100)
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Host instead: the active Pane and
# the Zoom from tmux, and what a program received from `capture-pane`.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/pane-swipes.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

APP=dev.muxify.app
SESSION=0
WINDOW="$SESSION:0"
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || DEVICE_ARGS=(--udid "$MUXIFY_E2E_DEVICE")

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

attach_to_bash() {
  attach_session "$SESSION" "${DEVICE_ARGS[@]}"
  agent-device wait 'label="Open Terminal chooser" enabled=true' 20000 >/dev/null 2>&1 \
    || fail "never reached Connected"
  agent-device wait 'text="bash"' 20000 >/dev/null 2>&1 \
    || fail "the Header never reported the sandbox Pane program"
  agent-device wait 'role="text-view" editable=true' 20000 >/dev/null 2>&1 \
    || fail "the Surface never became ready for input"
}

# The active Pane's index and the Window's Zoom, as `index zoomed`.
window_now() { on_host "tmux display-message -p -t '$WINDOW' '#{pane_index} #{window_zoomed_flag}'"; }
window_is() { [ "$(window_now)" = "$1" ]; }

# What the Layout map says, or nothing when there is no map.
map_label() {
  agent-device snapshot --json 2>/dev/null | python3 -c "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if (n.get('label') or '').startswith('Layout map'):
        print(n['label']); break
"
}
map_is() { [ "$(map_label)" = "$1" ]; }
# The middle of the Layout map, as `x y` in points.
map_middle() {
  agent-device snapshot --json 2>/dev/null | python3 -c "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if (n.get('label') or '').startswith('Layout map'):
        r = n['rect']; print(round(r['x'] + r['width'] / 2), round(r['y'] + r['height'] / 2)); break
"
}

# A one-finger drag on the Surface: where it starts, how far it goes, how long.
# A drag while the screen still moves to another Pane can be lost, so the
# screen stands still first.
drag() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device gesture pan "$1" "$2" "$3" "$4" "${5:-300}" >/dev/null 2>&1
}
# Past the commit point, a quarter of the Surface's width: 100 points here.
swipe_left() { drag 320 "${1:-400}" -220 0; }
swipe_right() { drag 80 "${1:-400}" 220 0; }

expect_window() {
  wait_until 8 "the Window at $1" window_is "$1" || fail "$2: the Window is at '$(window_now)', not '$1'"
  # tmux has the Pane before the app has painted it, and until then the app takes no other swipe.
  case $1 in *" 1") wait_until 8 "only the new Pane on screen" new_pane_alone || fail "$2: the app did not show only the new Pane" ;; esac
}
# Whether the app's log says that it shows tmux's active Pane and no other: the Pane that a swipe leaves is gone.
new_pane_alone() {
  local pane newest
  pane=$(on_host "tmux display-message -p -t '$WINDOW' '#{pane_id}'")
  newest=$(ls -t "$DATA"/muxify-logs/* 2>/dev/null | head -1)
  grep -hoE '"on screen: [^"]*"' "$newest" 2>/dev/null | tail -1 | grep -qE "^\"on screen: $pane\* [^|]*\"\$"
}
# For a drag that must change no Pane: nothing shows that the drag is over.
keeps_window() {
  # absence: no change of Pane comes from the drag
  sleep 1.5
  window_is "$1" || fail "$2: the Window is at '$(window_now)', not '$1'"
}

scrolled_back() { agent-device is exists 'id="scroll-position"' >/dev/null 2>&1; }
jump_to_latest() {
  agent-device press 'label="Jump to latest"' >/dev/null 2>&1
  agent-device wait absent 'id="scroll-position"' 5000 >/dev/null 2>&1 || fail "Jump to latest did not leave the Scrollback"
}
# The Pane's program, and whether it asks for the mouse.
runs() { [ "$(on_host "tmux display-message -p -t '$WINDOW.0' '#{pane_current_command}'")" = "$1" ]; }
mouse_flag_is() { [ "$(on_host "tmux display-message -p -t '$WINDOW.0' '#{mouse_any_flag}'")" = "$1" ]; }
in_pane() { on_host "tmux capture-pane -p -t '$WINDOW.0'" | grep -q "^$1\$"; }

DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
# How many times the app's log says the Topology has no Windows. After a Pane
# switch that is the black screen: a reply paired with the wrong command.
no_windows() { grep -rhF '"text":"no Windows"' "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }
# Each cell size the Surfaces of the app's latest launch reported, one a line.
# Every Surface draws the same font, so a second size is text drawn at another.
cells_reported() {
  local launch
  launch=$(ls -t "$DATA/muxify-logs" | head -1 | cut -d- -f1)
  cat "$DATA/muxify-logs/$launch"-* | grep -oE '"text":"cell [0-9.x]+ points"' | sort -u
}

echo "1/9  a Window with one Pane shows no Layout map"
attach_to_bash
[ -z "$(map_label)" ] || fail "one Pane, and there is a Layout map: $(map_label)"
swipe_left
keeps_window "0 0" "a swipe with one Pane"
echo "     no map, and a swipe goes nowhere"

echo "2/9  a swipe goes to the next or the previous Pane, and keeps the Zoom"
# Before the Attach, which then zooms the Window, as it does on a phone.
# Each new Pane runs the sandbox's own plain bash, not the user's shell.
on_host "tmux send-keys -t '$WINDOW.0' 'seq 1 300' Enter; \
    tmux split-window -h -t '$WINDOW.0'; \
    tmux split-window -v -t '$WINDOW.1'; \
    tmux select-pane -t '$WINDOW.0'"
[ "$(on_host "tmux display-message -p -t '$WINDOW' '#{window_panes}'")" = 3 ] \
  || fail "the Window did not get its three Panes"
attach_to_bash
expect_window "0 1" "after the Attach"
BLANK=$(no_windows)
swipe_left;  expect_window "1 1" "a swipe left from Pane 0"
swipe_left;  expect_window "2 1" "a swipe left from Pane 1"
swipe_left;  expect_window "0 1" "a swipe left from the last Pane"
swipe_right; expect_window "2 1" "a swipe right from Pane 0"
swipe_right; expect_window "1 1" "a swipe right from Pane 2"
# Most of the way across: the drag the iOS 26 content pop would take. The
# app keeps it off, so the drag is the Surface's (ADR 0080).
drag 60 400 280 0
expect_window "0 1" "a swipe right across the Surface"
# A pop that the drag began would be over once the screen stands still.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device is exists 'label="Open Terminal chooser" enabled=true' >/dev/null 2>&1 \
  || fail "a swipe right across the Surface left the Terminal Screen"
swipe_left
expect_window "1 1" "a swipe left from Pane 0 again"
# The map names Pane 1 once the app has the Topology after the swipe.
wait_until 8 "the map on Pane 1" map_is "Layout map, Pane 1 of 3" \
  || fail "the map says '$(map_label)' on Pane 1 of 3"
[ "$(no_windows)" = "$BLANK" ] || fail "after the swipes, the app's log says the Topology has no Windows"
echo "     0 → 1 → 2 → 0, then back 0 → 2 → 1 → 0, zoomed throughout, and the Topology kept its Windows"

echo "3/9  the Layout map names the active Pane and opens the Panes picker"
[ "$(map_label)" = "Layout map, Pane 1 of 3" ] || fail "the map says '$(map_label)' on Pane 1 of 3"
swipe_right
wait_until 8 "the map on Pane 0" map_is "Layout map, Pane 0 of 3" || fail "the map says '$(map_label)' on Pane 0 of 3"
agent-device press 'id="layout-map"' >/dev/null 2>&1
agent-device wait 'role=button label="Close Panes"' 5000 >/dev/null 2>&1 \
  || fail "a tap on the Layout map did not open the Panes picker"
agent-device press 'role=button label="Close Panes"' >/dev/null 2>&1
agent-device wait absent 'role=button label="Close Panes"' 5000 >/dev/null 2>&1 \
  || fail "the Panes picker did not close"
echo "     it follows the swipe, and a tap opens the picker"
# Step 9 taps here, where the map shows under the trial too.
MAP_AT=$(map_middle)
[ -n "$MAP_AT" ] || fail "the snapshot gives no place for the Layout map"

echo "4/9  a drag changes the Pane past a quarter of the width, or on a flick"
# Slow, so that the speed of the finger makes no swipe of it, and fast enough
# to leave the long press's 20 points before 0.35 s, so it is no Selection.
drag 300 400 -80 0 1000
keeps_window "0 1" "a slow 80 point drag"
drag 300 400 -160 0 1500
expect_window "1 1" "a slow 160 point drag"
drag 100 400 160 0 1500
expect_window "0 1" "a slow 160 point drag back"
# The 50 ms driver gesture can end with zero native travel. This gesture
# has measured release velocity above 600 pt/s and stays below the distance threshold.
drag 300 400 -80 0 100
expect_window "1 1" "an 80 point flick"
drag 100 400 80 0 100
expect_window "0 1" "an 80 point flick back"
drag 300 400 -120 100
keeps_window "0 1" "a diagonal drag"
jump_to_latest
echo "     the short slow drag and the diagonal one left Pane 0, the others did not"

echo "5/9  a vertical drag moves the Scrollback, and a swipe moves none"
scrolled_back && fail "the Pane is in its Scrollback before the drag"
drag 200 300 0 200
agent-device wait 'id="scroll-position"' 5000 >/dev/null 2>&1 || fail "a vertical drag did not move the Scrollback"
# The drag is over once the Scrollback moved, so the Pane reads at once.
window_is "0 1" || fail "a vertical drag: the Window is at '$(window_now)', not '0 1'"
jump_to_latest
swipe_left
expect_window "1 1" "a swipe after the scroll"
scrolled_back && fail "a swipe moved the Scrollback"
swipe_right
echo "     the pill came up for the drag only"

echo "6/9  a program that listens for the mouse: a swipe is the Pane's, a drag is the wheel"
# `cat -v` echoes the SGR of every mouse event it is sent. See regressions.sh.
# On the alternate screen, as a full-screen program is: there a drag is the
# program's to scroll, and on the normal screen it is the Scrollback.
on_host "tmux send-keys -t '$WINDOW.0' 'clear; printf \"\\033[?1049h\\033[?1000h\\033[?1006h\"; cat -v' Enter"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start"
on_host "tmux send-keys -t '$WINDOW.0' 'x'"
wait_until 5 "the Pane to ask for the mouse" mouse_flag_is 1 \
  || fail "the Pane never asked for the mouse; nothing below this means anything"
agent-device wait 'id="mouse-layer"' 5000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
received() { on_host "tmux capture-pane -p -t '$WINDOW.0'" | grep -c '\[<'; }
swipe_left
expect_window "1 1" "a swipe left on the mouse layer"
agent-device wait absent 'id="mouse-layer"' 5000 >/dev/null 2>&1 \
  || fail "the mouse layer followed the swipe to a Pane that does not ask for the mouse"
swipe_right
expect_window "0 1" "a swipe back to the Pane with the mouse"
agent-device wait 'id="mouse-layer"' 5000 >/dev/null 2>&1 \
  || fail "no mouse layer after the swipe back to the Pane that asks for the mouse"
swipe_right
expect_window "2 1" "a swipe right on the mouse layer"
swipe_left
expect_window "0 1" "a swipe back from the last Pane"
[ "$(received)" = 0 ] || fail "the program got mouse events from a swipe"
drag 200 300 0 200
got_wheel() { [ "$(received)" -gt 0 ]; }
wait_until 5 "the wheel in the program" got_wheel || fail "a vertical drag sent the program no wheel"
on_host "tmux capture-pane -p -t '$WINDOW.0'" | grep -q '\[<6[45];' \
  || fail "what the program got from a vertical drag is not a wheel"
# The drag is over once the program has the wheel, so the Pane reads at once.
window_is "0 1" || fail "a vertical drag on the mouse layer: the Window is at '$(window_now)', not '0 1'"
on_host "tmux send-keys -t '$WINDOW.0' C-c"
wait_until 5 "bash back in the Pane" runs bash || fail "C-c did not stop cat -v"
# The app can still send the drag's wheel after the first one arrived, as raw
# bytes, and after C-c they land in bash's line: a command typed there can
# lose its start. So the modes go off as the Pane's own output, written to
# its tty, which no input can change.
on_host "printf '\\033[?1006l\\033[?1000l\\033[?1049l' >\"\$(tmux display-message -p -t '$WINDOW.0' '#{pane_tty}')\""
wait_until 5 "the Pane to stop asking for the mouse" mouse_flag_is 0 || fail "the Pane still asks for the mouse"
echo "     the swipes sent the program nothing, the drag sent it the wheel"

echo "7/9  a Window that is not zoomed keeps its split across a swipe"
# Two Panes side by side, so each one is a known half of the Surface.
on_host "tmux kill-pane -t '$WINDOW.2'; tmux select-pane -t '$WINDOW.0'"
# The app zooms the Window again after the split changed.
wait_until 10 "the map on Pane 0 of 2" map_is "Layout map, Pane 0 of 2" \
  || fail "the map says '$(map_label)' after the kill of Pane 2"
expect_window "0 1" "after the kill of Pane 2"
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Options"' >/dev/null 2>&1
# The Window is zoomed, so the item says Unzoom Pane.
agent-device wait 'label="Unzoom Pane" role="button"' 5000 >/dev/null 2>&1 || fail "no Unzoom Pane option"
agent-device press 'label="Unzoom Pane" role="button"' >/dev/null 2>&1
expect_window "0 0" "after turning Zoom off"
# From the active Pane, on the left: the Surface's own gesture.
drag 180 400 -150 0
expect_window "1 0" "a swipe on the active Pane of a split"
# From Pane 0 again, which is now the other Pane: the layer over it.
drag 180 400 -150 0
expect_window "0 0" "a swipe on the other Pane of a split"
[ "$(cells_reported | wc -l | tr -d ' ')" = 1 ] \
  || fail "the Surfaces drew more than one cell size: $(cells_reported | tr '\n' ' ')"
echo "     0 → 1 → 0, never zoomed, and every Surface drew the same cell"

echo "8/9  a press that drifts a little opens a Selection, not a swipe or a scroll"
# Rows of text wide enough that the press and its drift both land on a word.
# C-c first: bash drops what the wheel of step 6 left on its line.
on_host "tmux send-keys -t '$WINDOW.0' C-c 'clear; seq -f \"selectable-text-%g\" 1 300' Enter"
wait_until 5 "the last row of seq" in_pane selectable-text-300 || fail "seq did not print its rows"
# 18 points in half a second: past the 10 points of an iOS long press, inside
# the 20 of the Selection's. Before ADR 0035 this drift was a drag.
close_selection() {
  agent-device press 100 150 >/dev/null 2>&1
  agent-device wait absent 'label="Copy"' 3000 >/dev/null 2>&1 || fail "a tap did not close the Selection"
}
drag 40 400 18 0 500
agent-device wait 'label="Copy"' 3000 >/dev/null 2>&1 || fail "a press that drifted sideways opened no Selection"
# The press is over once the Selection is open, so the Pane reads at once.
window_is "0 0" || fail "a press that drifted sideways: the Window is at '$(window_now)', not '0 0'"
close_selection
drag 40 400 0 18 500
agent-device wait 'label="Copy"' 3000 >/dev/null 2>&1 || fail "a press that drifted down opened no Selection"
scrolled_back && fail "a press that drifted down moved the Scrollback"
close_selection
echo "     both presses opened a Selection, and no Pane or Scrollback moved"

echo "9/9  under the trial, the Layout map only flashes after a switch"
# The app holds its settings in memory, so it is stopped before the file changes.
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
python3 -I - "$DATA/muxify-settings.json" <<'PY' || fail "could not turn on Hide the Panes picker"
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings["hidePanesPicker"] = True
json.dump(settings, open(path, "w"))
PY
on_host "tmux split-window -v -t '$WINDOW.1'; tmux select-pane -t '$WINDOW.0'"
attach_to_bash
expect_window "0 1" "after the Attach under the trial"
[ -z "$(map_label)" ] || fail "under the trial, there is a Layout map at the Attach: $(map_label)"
swipe_left
# It shows for 1.5 s, so the wait starts at once. The kept map is a button, and
# the flashed one is not.
agent-device wait 'role=other label="Layout map, Pane 1 of 3"' 5000 >/dev/null 2>&1 \
  || fail "under the trial, a swipe did not show the Layout map on Pane 1 of 3"
# Unquoted on purpose: x and y are two arguments.
agent-device press $MAP_AT >/dev/null 2>&1
agent-device wait absent 'label="Layout map, Pane 1 of 3"' 5000 >/dev/null 2>&1 \
  || fail "the flashed Layout map did not go away"
# absence: no Panes picker comes from the tap on the flashed map
sleep 1
agent-device is exists 'role=button label="Close Panes"' >/dev/null 2>&1 \
  && fail "a tap on the flashed Layout map opened the Panes picker"
expect_window "1 1" "after the tap on the flashed map"
echo "     no map at the Attach, the swipe showed it, it went away, and the tap opened nothing"

echo
echo "PASS: a swipe left or right on the Surface goes to the next or the previous"
echo "      Pane and keeps the Zoom, a vertical drag stays the Scrollback or the"
echo "      wheel, and the Layout map shows the active Pane and opens the Panes"
echo "      picker, or under the trial only flashes after a switch."
