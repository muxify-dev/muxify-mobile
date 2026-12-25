#!/bin/bash
# e2e: gesture:selection
# e2e proves: `src/tmux/selection-rows.ts` `src/lib/trackpad-gesture.ts` `src/lib/confirm-run-lines.ts` `patches/expo-libghostty.patch` `src/lib/long-press-trace.ts`
#
# The Selection on the Terminal Screen: a long press selects text the iOS way,
# and the system menu copies it and pastes into the Pane.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a long press on a word selects it, and Copy puts it on the clipboard
#      and ends the Selection, with the keyboard left down; the Log says
#      where the press ended and how long the rows took
#   2  a handle dragged along the row makes the Selection longer
#   3  a Selection across a row that tmux wrapped copies as one line
#   4  the keyboard goes down for a Selection, and a tap outside ends the
#      Selection and brings the keyboard back
#   5  a long press where there is no text offers Paste alone, and a paste of
#      two lines runs neither
#   6  in a Pane whose program listens for the mouse, a long press starts a
#      Selection and the program gets no click, and the Log has the press of
#      the mouse layer
#   7  a Pane Swipe is refused while a Selection is open, and a change of
#      Pane from the Host ends the Selection
#   8  a vertical drag moves a Pane with a Selection through its Scrollback,
#      and a handle held at the top edge takes the Selection past the first
#      row that was on screen
#   9  a long press at the left edge, on the bullet that starts an agent's
#      line, selects the word after the bullet
#  10  a long press on a URL selects the whole URL, and Copy Link in the
#      menu gives it too; a URL that tmux wrapped, over the mouse layer,
#      is selected whole from its second row
#
# For a program that runs each line of a paste, the phone asks first: Jest
# proves it in src/tmux/attach.test.ts and src/lib/confirm-run-lines.test.ts.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. The edit menu is, and the clipboard and the Host say
# what a Selection held and what a paste did.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/selection.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

APP=dev.muxify.app
SESSION=0
WINDOW="$SESSION:0"
PANE="$WINDOW.0"

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

# The app's Log of this launch, as the app writes it: one file per 256 KB
# segment, the newest file being the launch now running. See regressions.sh.
LOGS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-logs"
launch_log() {
  local newest
  newest=$(ls -t "$LOGS"/*.jsonl 2>/dev/null | head -1)
  [ -n "$newest" ] || return 0
  ls "$LOGS/$(basename "$newest" | cut -d. -f1)".*.jsonl | sort -t. -k2 -n | xargs cat
}
# Holds when the Log of this launch has a line that matches the ERE $1.
logged() { launch_log | grep -qE "$1"; }
# The grid the Surface last reported, and the Window's size, each as `colsxrows`.
surface() {
  launch_log | grep -oE 'Surface for %[0-9]+ reported [0-9]+x[0-9]+' | tail -1 | grep -oE '[0-9]+x[0-9]+$'
}
window() { on_host "tmux display-message -p -t '$WINDOW' '#{window_width}x#{window_height}'"; }
window_at_surface() { local s; s=$(surface); [ -n "$s" ] && [ "$s" = "$(window)" ]; }
# The active Pane's index and whether the Window is zoomed, as `0 1`.
window_now() { on_host "tmux display-message -p -t '$WINDOW' '#{pane_index} #{window_zoomed_flag}'"; }
window_is() { [ "$(window_now)" = "$1" ]; }

# measure reads the grid from the Host, so the Window must have the Surface's
# grid first. That is a report from the Surface and a round trip to the Host.
attach_at_surface_grid() {
  attach_session "$SESSION"
  wait_until 15 "the Window at the Surface's grid" window_at_surface \
    || fail "the Window never took the Surface's grid: $(window), Surface $(surface)"
}

# The Pane's lines, without the empty ones under the prompt.
pane() { on_host "tmux capture-pane -p -t '$PANE'" | grep -v '^[[:space:]]*$'; }
# The program in the Pane's foreground.
runs() { [ "$(on_host "tmux display-message -p -t '$PANE' '#{pane_current_command}'")" = "$1" ]; }
# Types a command after `clear`, on a fresh line, so its output starts on the first row.
type_command() {
  on_host "tmux send-keys -t '$PANE' C-c; tmux send-keys -t '$PANE' C-u; tmux send-keys -t '$PANE' \"clear; $1\" Enter"
}
# The typed command has gone with the clear, and the Pane ends with the line $1
# and the shell's prompt. With no $1, the Pane is the prompt alone.
shown() {
  pane | grep -q 'clear; ' && return 1
  if [ -z "$1" ]; then [ "$(pane)" = '$' ]; else [ "$(pane | tail -2)" = "$1"$'\n$' ]; fi && runs bash
}
# A Pane with only this command's output in it, from its first row down: the
# output ends with the line $2, and the shell is back at its prompt.
show() {
  type_command "$1"
  wait_until 5 "the output of $1" shown "${2:-}" || fail "the Pane did not show the output of $1: $(pane)"
}

# One fact about the screen from the accessibility tree. See each caller.
tree() { agent-device snapshot --json 2>/dev/null | WANT="${2:-}" python3 -c "$1"; }

# The Surface area's frame, as `x y width height`.
surface_frame() {
  tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n.get('identifier') == 'surface-area':
        r = n['rect']; print(r['x'], r['y'], r['width'], r['height']); break
"
}

# The labels of the edit menu's items, in order, or nothing when no menu is up.
# An item is a MenuItem in the tree that agent-device reads through XCTest, and has the role alone in its usual one.
# Holds when the edit menu reads $1. The menu draws a moment after the long press ends.
menu_is() { [ "$(menu_items)" = "$1" ]; }
menu_items() {
  tree "
import json, sys
seen = []
for n in json.load(sys.stdin)['data']['nodes']:
    if (n.get('type') == 'MenuItem' or n.get('role') == '_UIEditMenuListViewCell') and n.get('label') and n['label'] not in seen:
        seen.append(n['label'])
print(' | '.join(seen))
"
}
# Each reads a snapshot that worked: a failed one shows no menu either.
menu_up() { local items; items=$(menu_items) && [ -n "$items" ]; }
menu_closed() { local items; items=$(menu_items) && [ -z "$items" ]; }

# The middle of one item of the edit menu, as `x y`. By its frame: the label is
# on the cell and on its text.
menu_item_at() {
  tree "
import json, os, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if (n.get('type') == 'MenuItem' or n.get('role') == '_UIEditMenuListViewCell') and n.get('label') == os.environ['WANT']:
        r = n['rect']; print(round(r['x'] + r['width'] / 2), round(r['y'] + r['height'] / 2)); break
" "$1"
}
menu_has() { [ -n "$(menu_item_at "$1")" ]; }
# Taps one item of the edit menu once the menu shows it, and waits for the menu
# to close. The caller asserts what the item did, and that the menu closed.
menu_tap() {
  local at
  wait_until 8 "$1 in the edit menu" menu_has "$1" 2>/dev/null || return 1
  at=$(menu_item_at "$1")
  [ -n "$at" ] || return 1
  # shellcheck disable=SC2086
  agent-device press $at >/dev/null 2>&1
  wait_until 8 "the edit menu to close" menu_closed 2>/dev/null
  return 0
}
# Copy from the edit menu. Every Copy here takes text that the clipboard does
# not already hold, so a change of the clipboard is this Copy landing.
copy() {
  local before
  before=$(clipboard)
  menu_tap Copy || return 1
  wait_until 5 "the copy on the clipboard" clipboard_differs "$before" 2>/dev/null
  return 0
}

# The software keyboard is up when its return key is on screen. See key-row.sh.
keyboard_return() {
  tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n['type'] in ('Key', 'Button') and (n.get('label') or '').lower() == 'return':
        print('up'); break
"
}
keyboard_up() { [ -n "$(keyboard_return)" ]; }
# Down, read from a snapshot that worked: a failed one has no return key either.
keyboard_down() { local up; up=$(keyboard_return) && [ -z "$up" ]; }

clipboard() { agent-device clipboard read 2>/dev/null; }
clipboard_differs() { local now; now=$(clipboard) && [ -n "$now" ] && [ "$now" != "$1" ]; }

# The grid, from the Host, and the cell in points. The Window is zoomed, so the
# Pane's size is the Surface's. The cell is a little too big, because the grid
# does not fill the Surface: the checks keep to the first rows, where that
# stays well inside one cell.
measure() {
  read -r X0 Y0 WIDTH HEIGHT <<<"$(surface_frame)"
  [ -n "${HEIGHT:-}" ] || fail "no Surface area on screen"
  read -r COLS ROWS <<<"$(on_host "tmux display-message -p -t '$PANE' '#{pane_width} #{pane_height}'")"
}
# The middle of a cell, or a place in it: `at column row [across] [down]`, in cells.
at() {
  python3 -c "
import sys
x0, y0, w, h, cols, rows, col, row, dx, dy = map(float, sys.argv[1:])
print(round(x0 + (col + dx) * w / cols), round(y0 + (row + dy) * h / rows))
" "$X0" "$Y0" "$WIDTH" "$HEIGHT" "$COLS" "$ROWS" "$1" "$2" "${3:-0.5}" "${4:-0.5}"
}
cells() { python3 -c "import sys; print(round(float(sys.argv[1]) * float(sys.argv[2]) / float(sys.argv[3])))" "$1" "$2" "$3"; }
across() { cells "$1" "$WIDTH" "$COLS"; }
down() { cells "$1" "$HEIGHT" "$ROWS"; }

long_press() {
  # shellcheck disable=SC2046
  agent-device longpress $(at "$1" "$2") 800 >/dev/null 2>&1
  # The caller asserts what the menu holds.
  wait_until 8 "the edit menu" menu_up 2>/dev/null
}
# A drag of the handle at the end of a Selection that ends after `column` on
# `row`. The handle's knob hangs under the row.
drag_end_handle() {
  # shellcheck disable=SC2046
  agent-device gesture pan $(at "$1" "$2" 0 1.2) "$3" "$4" 700 >/dev/null 2>&1
  # iOS hides the edit menu while a handle moves, and shows it when the handle is let go.
  wait_until 8 "the edit menu after the drag" menu_up 2>/dev/null
}
tap_outside() {
  # shellcheck disable=SC2046
  agent-device press $(at 20 12) >/dev/null 2>&1
  # The caller asserts that the menu closed.
  wait_until 8 "the edit menu to close" menu_closed 2>/dev/null
}

echo "1/10  a long press on a word selects it, and Copy takes it and ends the Selection"
attach_at_surface_grid
measure
show "echo hello world; echo second line here" "second line here"
agent-device clipboard write "nothing yet" >/dev/null 2>&1
keyboard_up && fail "the keyboard is up before anything asked for it"
long_press 1 0
wait_until 5 "the menu to read Copy | Paste | Look Up" menu_is "Copy | Paste | Look Up" || fail "the menu on a word is '$(menu_items)'"
copy
[ "$(clipboard)" = "hello" ] || fail "Copy of the word gave '$(clipboard)'"
[ -z "$(menu_items)" ] || fail "the menu is still up after Copy"
# absence: the keyboard stays down after a Selection that began with it down
sleep 1
keyboard_up && fail "the keyboard came up after a Selection that began with it down"
# The Log lines of D4: the Surface's press, the Selection it asked for, and the rows.
wait_until 5 "the Surface's press in the Log" logged '"text":"%[0-9]+: long press began on the Surface"' \
  || fail "the Log has no press of the Surface: $(launch_log | grep -E 'long press|Selection' | tail -5)"
logged '"text":"Selection asked for at [0-9]+,[0-9]+"' || fail "the Log has no Selection asked for"
logged '"text":"painted [0-9]+ lines for the Selection, [0-9]+ back, [0-9]+ ms after the press"' \
  || fail "the Log has no time from the press to the rows: $(launch_log | grep 'for the Selection' | tail -3)"
echo "     hello is on the clipboard, the menu has gone, the keyboard is still down, and the Log has the press"

echo "2/10  a handle dragged along the row makes the Selection longer"
long_press 1 0
drag_end_handle 5 0 "$(across 5.6)" 0
copy || fail "no menu after the handle drag"
[ "$(clipboard)" = "hello world" ] || fail "Copy after the drag gave '$(clipboard)'"
echo "     hello world"

echo "3/10  a Selection across a row that tmux wrapped copies as one line"
# AAAA, a space, and enough B to fill the three rows after the first one.
show "printf 'AAAA %s\\\\n' \$(printf 'B%.0s' \$(seq $((COLS * 4 - 5))))" "$(printf 'B%.0s' $(seq "$COLS"))"
long_press 1 0
# iOS holds a handle on its row until the finger is about two rows away.
drag_end_handle 4 0 "$(across 2)" "$(down 3)"
copy || fail "no menu after the drag onto the wrapped row"
COPIED=$(clipboard)
[ "$(echo "$COPIED" | wc -l)" -eq 1 ] || fail "the wrapped row copied as more than one line: '$COPIED'"
echo "$COPIED" | grep -Eq '^AAAA B+$' || fail "the wrapped row copied as '$COPIED'"
[ "${#COPIED}" -gt "$COLS" ] || fail "the Selection did not reach the second row: '$COPIED'"
echo "     ${#COPIED} characters across $COLS columns, and no line break"

echo "4/10  the keyboard goes down for a Selection and comes back after it"
show "echo hello world" "hello world"
for _ in 1 2 3; do
  keyboard_up && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 8 "the keyboard to rise" keyboard_up 2>/dev/null && break
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"
# The Surface is laid out again over the keyboard, and a long press finds a cell by where it is.
agent-device wait stable 500 8000 >/dev/null 2>&1
long_press 1 0
wait_until 5 "the menu to read Copy | Paste | Look Up" menu_is "Copy | Paste | Look Up" || fail "no Selection with the keyboard up: '$(menu_items)'"
wait_until 8 "the keyboard to go down under the Selection" keyboard_down \
  || fail "the keyboard stayed up under the Selection"
tap_outside
[ -z "$(menu_items)" ] || fail "a tap outside left the menu up"
wait_until 8 "the keyboard to come back" keyboard_up \
  || fail "the keyboard did not come back after the Selection"
agent-device wait stable 500 8000 >/dev/null 2>&1
echo "     down, a tap outside, up again"

echo "5/10  a long press on no text offers Paste, and two lines run neither"
show "true"
agent-device clipboard write $'echo one\necho two' >/dev/null 2>&1
long_press 20 12
wait_until 5 "the menu to read Paste" menu_is "Paste" || fail "the menu where there is no text is '$(menu_items)'"
menu_tap Paste
# A paste that lands has passed any question iOS asks, so the question is read after it.
pasted() { [ "$(pane)" = $'$ echo one\necho two' ]; }
wait_until 5 "the two lines on the prompt" pasted 2>/dev/null
agent-device is exists 'label="Allow Paste"' >/dev/null 2>&1 && fail "iOS asked to allow the paste"
[ "$(pane)" = $'$ echo one\necho two' ] || fail "the paste left this in the Pane: $(pane)"
echo "     both lines are on the prompt, neither ran, and iOS asked nothing"

echo "6/10  a program that listens for the mouse: a long press selects and sends no click"
# \`cat -v\` echoes the SGR of every mouse event it is sent. See regressions.sh.
type_command "echo hello world; printf '\\\\033[?1000h\\\\033[?1006h'; cat -v"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start: $(pane)"
# A paint, so the mouse flag is read again: nothing in the control protocol
# announces it, so it is noticed with the rest of the Pane's state.
on_host "tmux send-keys -t '$PANE' 'x'"
agent-device wait 'id="mouse-layer"' 8000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
long_press 1 0
wait_until 5 "the menu to read Copy | Paste | Look Up" menu_is "Copy | Paste | Look Up" || fail "no Selection on the mouse layer: '$(menu_items)'"
agent-device is exists 'id="mouse-layer"' >/dev/null 2>&1 && fail "the mouse layer is over an open Selection"
copy
[ "$(clipboard)" = "hello" ] || fail "Copy on the mouse layer gave '$(clipboard)'"
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from the long press"
logged '"text":"%[0-9]+: long press began on the mouse layer after [0-9]+ ms"' \
  || fail "the Log has no press of the mouse layer: $(launch_log | grep 'long press' | tail -5)"
agent-device wait 'id="mouse-layer"' 8000 >/dev/null 2>&1 || fail "no mouse layer after the Selection"
# The shell, not cat -v, must read the command that turns the mouse off.
on_host "tmux send-keys -t '$PANE' C-c"
wait_until 5 "the shell in the foreground" runs bash || fail "C-c did not stop cat -v"
on_host "tmux send-keys -t '$PANE' \"printf '\\\\033[?1006l\\\\033[?1000l'; clear\" Enter"
echo "     hello is on the clipboard, and the program got nothing"

echo "7/10  no Pane Swipe under a Selection, and a change of Pane ends it"
show "echo hello world" "hello world"
on_host "tmux split-window -h -t '$PANE'; tmux select-pane -t '$PANE'"
attach_at_surface_grid
# measure reads the zoomed Pane's grid.
wait_until 10 "the Window zoomed on Pane 0" window_is "0 1" \
  || fail "the Window is at '$(window_now)' after the Attach"
measure
long_press 1 0
wait_until 5 "the menu to read Copy | Paste | Look Up" menu_is "Copy | Paste | Look Up" || fail "no Selection before the swipe: '$(menu_items)'"
# shellcheck disable=SC2046
agent-device gesture pan $(at 28 12) -150 0 300 >/dev/null 2>&1
# absence: no change of Pane comes from a swipe under an open Selection
sleep 1.5
[ "$(window_now)" = "0 1" ] || fail "a swipe changed the Pane under an open Selection"
on_host "tmux select-pane -Z -t '$WINDOW.1'"
wait_until 8 "the Selection to end" menu_closed || fail "the Selection outlived a change of Pane"
# A swipe while the screen still moves to the other Pane is not read as a swipe.
agent-device wait stable 500 8000 >/dev/null 2>&1
# shellcheck disable=SC2046
agent-device gesture pan $(at 28 12) -150 0 300 >/dev/null 2>&1
wait_until 8 "the swipe to Pane 0" window_is "0 1" \
  || fail "a swipe after the Selection did not change the Pane: $(window_now)"
on_host "tmux kill-pane -t '$WINDOW.1'"
# The screen lets go of the Pane that went before check 8 measures the one left.
agent-device wait stable 500 8000 >/dev/null 2>&1
echo "     the swipe waited for the Selection to end"

echo "8/10  a Selection goes into the Scrollback, by a drag and by a handle at the edge"
measure
show "seq 1000 1300" 1300
# The number in the first row. 1300 is on the row above the prompt.
TOP=$((1300 - (ROWS - 2)))
SELECTED=$((TOP + 3))
long_press 1 3
wait_until 5 "the menu to read Copy | Paste | Look Up" menu_is "Copy | Paste | Look Up" || fail "no Selection on a number: '$(menu_items)'"
# Off the handles: the Pane moves under the Selection.
# shellcheck disable=SC2046
agent-device gesture pan $(at 25 6) 0 "$(down 6)" 400 >/dev/null 2>&1
agent-device wait 'id="scroll-position"' 8000 >/dev/null 2>&1 \
  || fail "a vertical drag with a Selection open did not move the Scrollback"
# A tap on a Pane that still moves stops it, and does not end the Selection.
agent-device wait stable 500 8000 >/dev/null 2>&1
tap_outside
[ -z "$(menu_items)" ] || fail "a tap outside left the menu up in the Scrollback"
agent-device press 'label="Jump to latest"' >/dev/null 2>&1
agent-device wait absent 'id="scroll-position"' 8000 >/dev/null 2>&1 \
  || fail "the Pane did not go back to the live bottom"
# With the keyboard up the Window is slid, and the first row is not on screen.
for _ in 1 2 3; do
  keyboard_down && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 8 "the keyboard to go down" keyboard_down 2>/dev/null && break
done
keyboard_up && fail "the Keyboard button did not put the keyboard down"
# The Window slides back with the keyboard, and the long press finds row 3 by where measure saw it.
agent-device wait stable 500 8000 >/dev/null 2>&1

long_press 1 3
# The start handle, from its row to above the Surface, slowly: it is held at
# the top edge for the last part of the way.
read -r HANDLE_X HANDLE_Y <<<"$(at 0 3 0.4 0.3)"
agent-device gesture pan "$HANDLE_X" "$HANDLE_Y" 30 "$(python3 -c "print(round($Y0 - 20 - $HANDLE_Y))")" 6000 >/dev/null 2>&1
agent-device wait 'id="scroll-position"' 8000 >/dev/null 2>&1 \
  || fail "a handle held at the top edge did not move the Scrollback"
copy || fail "no menu after the handle was let go at the edge"
COPIED=$(clipboard)
FIRST=$(($(echo "$COPIED" | sed -n 2p) - 1))
LAST=$(echo "$COPIED" | tail -1)
[ "$LAST" = "$SELECTED" ] || fail "the Selection ends at '$LAST', not at $SELECTED"
[ "$FIRST" -lt "$TOP" ] || fail "the Selection starts at $FIRST, not above $TOP, the first row on screen before the drag"
[ "$(echo "$COPIED" | wc -l)" -eq $((LAST - FIRST + 1)) ] || fail "the copy does not have one line for each number"
echo "     $FIRST to $LAST: $((TOP - FIRST)) lines above the first row that was on screen"

# escape date: 2026-12-06
# escape bug: a long press at the left edge on an agent's line shows Copy with only the bullet selected
# escape found: user
# escape layer: e2e
# escape state: fixed
echo "9/10  a long press at the left edge on a bullet selects the word after it"
# Check 8 left the Pane up in its Scrollback.
agent-device press 'label="Jump to latest"' >/dev/null 2>&1
agent-device wait absent 'id="scroll-position"' 8000 >/dev/null 2>&1 \
  || fail "the Pane did not go back to the live bottom"
show "printf '\\xe2\\x8f\\xba hello there\\n'" "⏺ hello there"
agent-device clipboard write "nothing yet" >/dev/null 2>&1
# The finger's edge: the first points of column 0, where the bullet is.
# shellcheck disable=SC2046
agent-device longpress $(at 0 0 0.3) 800 >/dev/null 2>&1
wait_until 8 "the edit menu" menu_up 2>/dev/null || fail "no menu after a long press at the left edge"
copy || fail "no Copy after a long press at the left edge"
[ "$(clipboard)" = "hello" ] || fail "a long press on the bullet selected '$(clipboard)', not the word after it"
echo "     hello is on the clipboard"

echo "10/10  a long press on a URL selects the whole URL, and Copy Link gives it"
LINK="https://example.com/docs/a-b?x=1"
show "echo 'see $LINK.'" "see $LINK."
agent-device clipboard write "nothing yet" >/dev/null 2>&1
# Inside "example": the iOS word breaks would take that word alone.
long_press 10 0 || fail "no menu after a long press on the URL"
menu_has "Copy Link" || fail "the menu on a URL is '$(menu_items)', with no Copy Link"
menu_has "Open Link" || fail "the menu on a URL is '$(menu_items)', with no Open Link"
copy || fail "no Copy after a long press on the URL"
[ "$(clipboard)" = "$LINK" ] || fail "a long press on the URL selected '$(clipboard)', not the whole URL"
agent-device clipboard write "nothing yet" >/dev/null 2>&1
long_press 30 0 || fail "no menu after a second long press on the URL"
menu_tap "Copy Link" || fail "no Copy Link in the menu: '$(menu_items)'"
wait_until 5 "the link on the clipboard" clipboard_differs "nothing yet" 2>/dev/null
[ "$(clipboard)" = "$LINK" ] || fail "Copy Link gave '$(clipboard)'"
agent-device wait 'label="Link copied"' 5000 >/dev/null 2>&1 || fail "no Note after Copy Link"
# The Note is a Banner over the first rows: the next press is on them.
agent-device wait absent 'label="Link copied"' 8000 >/dev/null 2>&1 || fail "the Note after Copy Link did not go"
# A URL wider than the Pane, under a program that listens for the mouse: the
# press is on its second row, over the mouse layer.
WIDE="https://example.com/$(printf 'w%.0s' $(seq "$COLS"))"
type_command "echo '$WIDE'; printf '\\033[?1000h\\033[?1006h'; cat -v"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start: $(pane)"
on_host "tmux send-keys -t '$PANE' 'x'"
agent-device wait 'id="mouse-layer"' 8000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
agent-device clipboard write "nothing yet" >/dev/null 2>&1
long_press 5 1 || fail "no menu after a long press on the wrapped URL"
copy || fail "no Copy after a long press on the wrapped URL"
[ "$(clipboard)" = "$WIDE" ] || fail "a long press on the second row of a wrapped URL selected '$(clipboard)'"
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from the long press"
on_host "tmux send-keys -t '$PANE' C-c"
wait_until 5 "the shell in the foreground" runs bash || fail "C-c did not stop cat -v"
on_host "tmux send-keys -t '$PANE' \"printf '\\\\033[?1006l\\\\033[?1000l'; clear\" Enter"
echo "     $LINK, from Copy and from Copy Link, and a URL of ${#WIDE} characters over two rows"

echo
echo "PASS: a long press selects text on the Surface, the handles and the edges"
echo "      take the Selection across rows and into the Scrollback, Copy gives the"
echo "      text as it was typed, and Paste goes in without a prompt and runs nothing."
