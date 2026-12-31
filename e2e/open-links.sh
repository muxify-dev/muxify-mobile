#!/bin/bash
# e2e: gesture:link-tap
# e2e proves: `src/tmux/row-links.ts` `modules/grip-touch/*` `src/components/edge-grip.tsx`
#
# A tap on a link in the active Pane opens the page on the phone, in the Web
# View, as a Phone Tab. The program in the Pane gets no click.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a shell prints an OSC 8 link. A tap on it opens the Web View on its
#      page, the keyboard stays down, and the Pane gets no byte from the tap
#   2  a tap on a `file://` link and a tap on plain text do what they did
#      before: the keyboard comes up, and no page opens
#   3  a Pane whose program listens for the mouse prints a link. A tap on it
#      opens the Web View, and the program gets no SGR click. A tap on the
#      second row of a wrapped URL opens it whole
#   4  a short tap on the Grip goes to the link under it, in a mouse Pane, in
#      a plain Pane and in the Web View, and a hold there opens the Fan and
#      not the link (ADR 0099)
#   5  a link in the Scrollback opens its page too
#
# Jest proves the plain URL (src/tmux/row-links.test.ts, src/tmux/pane-view.test.ts)
# and e2e/phone-tabs.sh taps one. A tap beside a link in a mouse Pane sends the
# click in e2e/regressions.sh, and a page that loads once is in e2e/live-pages.sh.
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
. "$(dirname "$0")/lib/attach.sh"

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
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && return
  local since=$SECONDS
  agent-device wait 'id="web-view-title"' 8000 >/dev/null 2>&1 || fail "the Web View has no Header title"
  echo "     the Header title came $((SECONDS - since)) s after the page"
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

echo "0/5  pages at 127.0.0.1, and a Pane with links in it"
PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
mkdir -p "$ROOT/www"
for name in a scrolled wrapped under; do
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
attach_session "$SESSION" "${device[@]}"
measure
echo "     serving $BASE, the Surface is $COLS by $ROWS"
# A URL one and a half rows long, so that tmux wraps it onto one more row.
HEAD="$BASE/wrapped.html?pad="
PAD=$(printf 'w%.0s' $(seq $((COLS * 3 / 2 - ${#HEAD}))))
WRAPPED_URL="$HEAD$PAD"

echo "1/5  a tap on an OSC 8 link opens the Web View, with no keyboard and no byte for the Pane"
show "sh $ROOT/links.sh"
BEFORE=$(pane)
keyboard_up && fail "the keyboard is up before anything asked for it"
tap 3 0
page_on_top "link-a-marker" "a tap on the OSC 8 link did not open its page"
keyboard_up && fail "the keyboard came up with the page"
back_to_pane
[ "$(pane)" = "$BEFORE" ] || fail "the tap changed the Pane: $(pane)"
echo "     the page opened, the keyboard stayed down and the Pane has no new byte"

echo "2/5  a tap on a file link and on plain text do what they did"
keyboard_up && fail "the keyboard is up before the tap on plain text"
tap 3 3
wait_until 5 "the keyboard is up" keyboard_up || fail "a tap on plain text did not raise the keyboard"
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && fail "plain text opened the Web View"
# With the keyboard up, a tap on a file link is a tap as ever: it takes it down.
tap 8 2
wait_until 5 "the keyboard is down" keyboard_down || fail "a tap on a file link did not take the keyboard down, as a tap does"
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && fail "a file link opened the Web View"
echo "     plain text raised the keyboard, the file link took it down, and no page opened"

echo "3/5  a program that listens for the mouse: a tap on a link opens the page and sends no click"
# \`cat -v\` echoes the SGR of every mouse event it is sent. See regressions.sh.
show "printf '\\\\033[?1000h\\\\033[?1006h'; sh $ROOT/links.sh; echo $WRAPPED_URL; cat -v"
on_host "tmux send-keys -t '$PANE' 'x'"
agent-device wait 'id="mouse-layer"' 10000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
tap 3 0
page_on_top "link-a-marker" "a tap on the link in a mouse Pane did not open its page"
back_to_pane
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from a tap on a link: $(pane)"
# Row 4 is the start of the wrapped URL, and row 5 goes on with it.
tap 2 5
page_on_top "link-wrapped-marker" "a tap on the second row of a wrapped URL did not open its page"
back_to_pane
grep -q "GET /wrapped.html?pad=$PAD " "$ROOT/www.log" || fail "the wrapped URL did not open whole: $(grep wrapped "$ROOT/www.log")"
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from a tap on a wrapped URL: $(pane)"
echo "     the pages opened with no click"

echo "4/5  a short tap on the Grip goes to the link under it, and a hold there opens the Fan"
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
said() { grep -rhF "\"text\":\"$1\"" "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }
said_over() { [ "$(said "$1")" -gt "$2" ]; }
said_more() { wait_until 10 "\"$1\" in the app's log" said_over "$1" "$2"; }
# The Grip's centre, as `x y`. See edge-drawer.sh: the small node with its label.
grip_centre() {
  tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    r = n.get('rect') or n.get('frame') or {}
    if n.get('label') == 'Grip actions' and r.get('width', 0) < 100:
        print(int(r['x'] + r['width'] / 2), int(r['y'] + r['height'] / 2)); break
"
}
read -r GX GY <<<"$(grip_centre)"
[ -n "${GY:-}" ] || fail "no Grip on the Terminal Screen"
# A page that is one link from top to bottom, so the Grip is over it wherever it is.
cat >"$ROOT/www/under.html" <<HTML
<!doctype html><title>E2E link under the Grip</title>
<meta name="viewport" content="width=device-width">
<style>html, body { margin: 0; height: 100%; } a { display: block; height: 100vh; font-size: 32px; }</style>
<a href="/a.html">link-under-marker</a>
HTML
# Every row but the last is a link to that page, as wide as the Pane.
FILL=$(printf 'g%.0s' $(seq "$COLS"))
cat >"$ROOT/fill.sh" <<SH
i=1
while [ \$i -lt $ROWS ]; do printf '\033]8;;$BASE/under.html\033\\\\$FILL\033]8;;\033\\\\\n'; i=\$((i + 1)); done
SH
# A hold that opens the Fan, and no page: \`$1\` says where.
hold_opens_the_fan() {
  local fans
  fans=$(said "the Fan opened")
  agent-device longpress "$GX" "$GY" 900 >/dev/null 2>&1
  said_more "the Fan opened" "$fans" || fail "a hold on the Grip $1 did not open the Fan"
}
tap_passes() {
  local passed
  passed=$(said "the Grip passed a tap through")
  agent-device press "$GX" "$GY" >/dev/null 2>&1
  page_on_top "$2" "a tap on the Grip $1 did not open the link under it"
  said_over "the Grip passed a tap through" "$passed" || fail "the Grip did not say that it passed the tap $1 through"
}

show "printf '\\\\033[?1000h\\\\033[?1006h'; sh $ROOT/fill.sh; cat -v"
on_host "tmux send-keys -t '$PANE' 'x'"
agent-device wait 'id="mouse-layer"' 10000 >/dev/null 2>&1 || fail "no mouse layer over the Pane"
hold_opens_the_fan "in a mouse Pane"
# absence: the hold opens no page, after the time a tap's page takes to come in.
sleep 2
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && fail "a hold on the Grip in a mouse Pane opened the link"
tap_passes "in a mouse Pane" "link-under-marker"
back_to_pane
[ "$(pane | grep -c '\[<')" = 0 ] || fail "the program got a click from the Grip: $(pane)"
echo "     a mouse Pane: the hold opened the Fan, the tap opened the link, and no click went to the program"

show "printf '\\\\033[?1006l\\\\033[?1000l'; sh $ROOT/fill.sh"
hold_opens_the_fan "on the Surface"
# absence: as above, the hold opens no page.
sleep 2
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && fail "a hold on the Grip on the Surface opened the link"
tap_passes "on the Surface" "link-under-marker"
echo "     the Surface: the hold opened the Fan, and the tap opened the link"

# The Web View is on that page now, and the Grip is in the same place.
hold_opens_the_fan "in the Web View"
# absence: the hold does not follow the page's link.
sleep 2
agent-device is exists 'text="link-a-marker"' >/dev/null 2>&1 && fail "a hold on the Grip in the Web View followed the link"
tap_passes "in the Web View" "link-a-marker"
back_to_pane
echo "     the Web View: the hold opened the Fan, and the tap followed the page's link"

echo "5/5  a link in the Scrollback opens its page"
# Out of mouse mode, and with a Scrollback that starts at the link.
show "printf '\\\\033[?1006l\\\\033[?1000l'"
on_host "tmux clear-history -t '$PANE'"
# The link takes sixteen rows in a row, below a few rows that the typed command
# leaves at the start of the Scrollback. So a tap on row 12 hits one of them,
# also when the swipes reach the oldest line.
show "for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16; do echo $BASE/scrolled.html; done; seq 1 $((ROWS * 2))"
for _ in $(seq 8); do agent-device swipe 200 140 200 440 >/dev/null 2>&1; done
agent-device wait stable 500 10000 >/dev/null 2>&1
tap 10 12
page_on_top "link-scrolled-marker" "a tap in the Scrollback did not open the link"
echo "     the link in the Scrollback opened its page"

echo
echo "PASS: a tap on a link opens a Phone Tab in the Web View, also through the Grip, and the program in the Pane gets no click."
