#!/bin/bash
# e2e: gesture:link-tap
# e2e proves: `src/tmux/row-links.ts`
#
# A tap on a link in the active Pane opens the page on the phone, in the Web
# View, as a Phone Tab. The program in the Pane gets no click.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a shell prints an OSC 8 link and a plain URL. A tap on each opens the
#      Web View on its page, the keyboard stays down, and the Pane gets no
#      byte from the tap
#   2  a second tap on the same link shows the same page: it did not load
#      again, and the server saw one request
#   3  a tap on a `file://` link and a tap on plain text do what they did
#      before: the keyboard comes up, and no page opens
#   4  a Pane whose program listens for the mouse prints a link. A tap on it
#      opens the Web View, and the program gets no SGR click. A tap beside the
#      link still sends the click
#   5  a link in the Scrollback opens its page too
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. The Web View's page, the keyboard and the Pane's input
# are: the page by its text, and the Pane by `tmux capture-pane`.
#
# The pages are served at 127.0.0.1, which the simulator reaches as the Mac:
# a host that the Browser Tab filter of ADR 0017 would not list, and that a
# tapped link tries all the same.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/open-links.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
SESSION=0
WINDOW="$SESSION:0"
PANE="$WINDOW.0"
ROOT=$MUXIFY_E2E_ROOT
WINDOW_NAME=open-links-window

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

SERVER=
trap '[ -n "$SERVER" ] && kill $SERVER 2>/dev/null' EXIT

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
  agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
  agent-device wait 'label="Host Options"' 15000 >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
    || fail "never reached Connected"
  agent-device wait stable 500 10000 >/dev/null 2>&1
}

# The Pane's lines, without the empty ones under the prompt.
pane() { on_host "tmux capture-pane -p -t '$PANE'" | grep -v '^[[:space:]]*$'; }
# A Pane with only this command's output in it, from its first row down.
show() {
  on_host "tmux send-keys -t '$PANE' C-c; tmux send-keys -t '$PANE' C-u; tmux send-keys -t '$PANE' \"clear; $1\" Enter"
  wait_until 5 "the Pane ran: $1" shown || fail "the Pane never ran: $1"
}
# The typed line is gone once \`clear\` ran, and the command's output or the prompt is there.
shown() { local now; now=$(pane); [ -n "$now" ] && ! grep -q 'clear; ' <<<"$now"; }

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

# The software keyboard is up when its return key is on screen. See key-row.sh.
keyboard_down() { ! keyboard_up; }
keyboard_up() {
  [ -n "$(tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n['type'] in ('Key', 'Button') and (n.get('label') or '').lower() == 'return':
        print('up'); break
")" ]
}

# The grid, from the Host, and the cell in points. The Window is zoomed, so the
# Pane's size is the Surface's.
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

tap() {
  # shellcheck disable=SC2046
  agent-device press $(at "$1" "$2") >/dev/null 2>&1
}

page_on_top() {
  agent-device wait "text=\"$1\"" 20000 >/dev/null 2>&1 || fail "$2"
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 || fail "the Web View has no Header title"
}

# The load id the page's script wrote, of the page on screen.
load_id() {
  agent-device snapshot 2>/dev/null | grep -oE 'load-[a-z0-9]{8}' | head -1
}

# The Web View's Title Sheet, and the Window in it: the Terminal Screen again,
# with the page left as it was.
back_to_pane() {
  # A press while the page still comes in can be lost, and so can one on a sheet that still moves.
  agent-device wait stable 500 10000 >/dev/null 2>&1
  agent-device press 'id="web-view-title"' >/dev/null 2>&1
  agent-device wait 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Web View's Title Sheet never opened"
  agent-device wait stable 500 10000 >/dev/null 2>&1
  agent-device press "role=button label=\"$WINDOW_NAME\"" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "the Window pick did not go to the Terminal Screen"
  agent-device wait stable 500 10000 >/dev/null 2>&1
}

clicked() { [ "$(pane | grep -c '\[<0;')" -ge 1 ]; }
requests() { grep -c "GET /$1 " "$ROOT/www.log" 2>/dev/null || true; }

echo "0/5  pages at 127.0.0.1, and a Pane with links in it"
PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
mkdir -p "$ROOT/www"
for name in a b mouse scrolled wrapped; do
  cat >"$ROOT/www/$name.html" <<HTML
<!doctype html><title>E2E link $name</title>
<meta name="viewport" content="width=device-width">
<h1>link-$name-marker</h1>
<p id="load"></p>
<script>
  document.getElementById('load').textContent = 'load-' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
</script>
HTML
done
python3 -u -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT/www" >"$ROOT/www.log" 2>&1 &
SERVER=$!
wait_until 5 "the page server answers" curl -s -o /dev/null "http://127.0.0.1:$PORT/a.html" || fail "the page server never answered"
: >"$ROOT/www.log"
BASE="http://127.0.0.1:$PORT"
# Row 0 is an OSC 8 link, row 1 a plain URL, row 2 a file link, row 3 text.
cat >"$ROOT/links.sh" <<SH
printf '\033]8;;$BASE/a.html\033\\\\open page A\033]8;;\033\\\\\n'
echo "$BASE/b.html"
echo "file:///tmp/e2e-open-links.txt"
echo "no link in this row"
SH
echo hello >/tmp/e2e-open-links.txt
on_host "tmux rename-window -t '$WINDOW' $WINDOW_NAME"
attach
measure
echo "     serving $BASE, the Surface is $COLS by $ROWS"
# A URL one and a half rows long, so that tmux wraps it onto one more row.
HEAD="$BASE/wrapped.html?pad="
PAD=$(printf 'w%.0s' $(seq $((COLS * 3 / 2 - ${#HEAD}))))
WRAPPED_URL="$HEAD$PAD"

echo "1/5  a tap on an OSC 8 link and on a plain URL opens the Web View, with no keyboard and no byte for the Pane"
show "sh $ROOT/links.sh"
BEFORE=$(pane)
keyboard_up && fail "the keyboard is up before anything asked for it"
tap 3 0
page_on_top "link-a-marker" "a tap on the OSC 8 link did not open its page"
keyboard_up && fail "the keyboard came up with the page"
LOAD_A=$(load_id)
[ -n "$LOAD_A" ] || fail "the page A has no load id"
back_to_pane
[ "$(pane)" = "$BEFORE" ] || fail "the tap changed the Pane: $(pane)"
tap 10 1
page_on_top "link-b-marker" "a tap on the plain URL did not open its page"
keyboard_up && fail "the keyboard came up with the second page"
back_to_pane
[ "$(pane)" = "$BEFORE" ] || fail "the second tap changed the Pane: $(pane)"
echo "     both pages opened, the keyboard stayed down and the Pane has no new byte"

echo "2/5  a second tap on the same link shows the same page"
tap 3 0
page_on_top "link-a-marker" "the second tap on the link did not show its page"
[ "$(load_id)" = "$LOAD_A" ] || fail "the second tap loaded the page again: $LOAD_A, then $(load_id)"
[ "$(requests a.html)" = 1 ] || fail "the server saw $(requests a.html) requests for page A, not 1"
back_to_pane
echo "     $LOAD_A, one request"

echo "3/5  a tap on a file link and on plain text do what they did"
keyboard_up && fail "the keyboard is up before the tap on plain text"
tap 3 3
wait_until 5 "the keyboard is up" keyboard_up || fail "a tap on plain text did not raise the keyboard"
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && fail "plain text opened the Web View"
# With the keyboard up, a tap on a file link is a tap as ever: it takes it down.
tap 8 2
wait_until 5 "the keyboard is down" keyboard_down || fail "a tap on a file link did not take the keyboard down, as a tap does"
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && fail "a file link opened the Web View"
echo "     plain text raised the keyboard, the file link took it down, and no page opened"

echo "4/5  a program that listens for the mouse: a tap on a link opens the page and sends no click"
# \`cat -v\` echoes the SGR of every mouse event it is sent. See regressions.sh.
show "printf '\\\\033[?1000h\\\\033[?1006h'; sh $ROOT/links.sh; echo $WRAPPED_URL; cat -v"
on_host "tmux send-keys -t '$PANE' 'x'"
agent-device wait 'id="mouse-layer"' 10000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
tap 3 0
page_on_top "link-a-marker" "a tap on the link in a mouse Pane did not open its page"
back_to_pane
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from a tap on a link: $(pane)"
tap 10 1
page_on_top "link-b-marker" "a tap on the plain URL in a mouse Pane did not open its page"
back_to_pane
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from a tap on a plain URL: $(pane)"
# Row 4 is the start of the wrapped URL, and row 5 goes on with it.
tap 2 5
page_on_top "link-wrapped-marker" "a tap on the second row of a wrapped URL did not open its page"
back_to_pane
grep -q "GET /wrapped.html?pad=$PAD " "$ROOT/www.log" || fail "the wrapped URL did not open whole: $(grep wrapped "$ROOT/www.log")"
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from a tap on a wrapped URL: $(pane)"
tap 15 9
wait_until 5 "a click in the Pane" clicked || fail "a tap beside the link sent no click: $(pane)"
echo "     the pages opened with no click, and a tap beside the link clicked"

echo "5/5  a link in the Scrollback opens its page"
# Out of mouse mode, and with a Scrollback that starts at the link.
show "printf '\\\\033[?1006l\\\\033[?1000l'"
on_host "tmux clear-history -t '$PANE'"
show "echo $BASE/scrolled.html; seq 1 $((ROWS * 2))"
to_top() {
  for _ in $(seq 8); do agent-device swipe 200 140 200 440 >/dev/null 2>&1; done
  agent-device wait stable 500 10000 >/dev/null 2>&1
}
# A tap that is not on a link takes a scrolled Pane back to the bottom, so each
# try starts from the top of the Scrollback again.
FOUND=
for row in 0 1 2 3 4 5 6 7; do
  to_top
  tap 10 "$row"
  if agent-device wait "text=\"link-scrolled-marker\"" 4000 >/dev/null 2>&1; then FOUND=$row; break; fi
done
[ -n "$FOUND" ] || fail "no row at the top of the Scrollback opened the link"
echo "     the link in row $FOUND of the Scrollback opened its page"
back_to_pane

echo
echo "PASS: a tap on a link opens a Phone Tab in the Web View, and the program in the Pane gets no click."
