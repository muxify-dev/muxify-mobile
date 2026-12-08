#!/bin/bash
# e2e: seam:browser-tabs
# e2e proves: `src/domain/window-pages.ts` `src/hooks/use-open-pages.ts` `src/browser/tabs.ts` `src/storage/device-store.ts`
#
# The Title Sheet lists the pages open on the phone first, then the Mac's other
# Browser Tabs, and the phone keeps its Phone Tabs after an app restart
# (ADR 0056).
#
# What this proves, against the sandbox's Session 0:
#
#   1  a link tapped in the Pane opens a Phone Tab, which the Title Sheet lists
#      first, marked "on this phone", ahead of the Mac's Browser Tabs
#   2  a Mac Browser Tab opened on the phone moves up, behind the Phone Tab
#      and marked "also on the Mac", and goes back down after Close Page. The
#      Phone Tab's URL is a Mac Tab now too, so its row shows both marks
#   3  after an app restart the Phone Tab row is still there, and a tap on it
#      loads the page
#   4  Close Page on the Phone Tab takes the mark off: its URL is a Mac Tab
#      again, last among them
#
# That a Phone Tab whose URL is also a Mac Tab is one row, with both marks, is
# proved in Jest: src/domain/window-pages.test.ts and
# src/hooks/use-title-sheet-drawer.test.tsx.
#
# A row of a page is `Tab <title or address>`. Where the page is open is the
# row's value: "on this phone", and "also on the Mac". No value: a Mac Tab
# that is not open on the phone.
#
# The pages are served at this Mac's Tailscale address, as in
# e2e/browser-tabs.sh: the Mac's Tabs at that address are listed, and a tapped
# link is tried at any address.
#
# Requires a configured .env.local, a booted simulator and Tailscale up on this Mac.
# Usage:  bash e2e/phone-tabs.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
SESSION=0
WINDOW_NAME=phone-tabs-window
ROOT=$MUXIFY_E2E_ROOT
PANE="$SESSION:0.0"

on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

SERVER=
trap '[ -n "$SERVER" ] && kill $SERVER 2>/dev/null' EXIT

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
  agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' --settle >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
    || fail "the header never showed a program, so the Attach never connected"
  agent-device wait stable 500 10000 >/dev/null 2>&1
}

# One fact about the screen from the accessibility tree.
tree() { agent-device snapshot --json 2>/dev/null | python3 -c "$1"; }

# The page rows of the Title Sheet in the order they are on screen, as
# `label|value`, one to a line.
tab_rows() {
  tree "
import json, sys
nodes = json.load(sys.stdin)['data']['nodes']
for n in sorted((n for n in nodes if (n.get('label') or '').startswith('Tab ')), key=lambda n: n['rect']['y']):
    print(n['label'] + '|' + (n.get('value') or ''))
"
}

open_sheet() {
  # A press while a push or a pop still moves can be lost.
  agent-device wait stable 500 10000 >/dev/null 2>&1
  agent-device press "id=\"$1\"" >/dev/null 2>&1
  agent-device wait 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Title Sheet never opened from $1"
  # A press on a sheet that still moves lands nowhere.
  agent-device wait stable 500 10000 >/dev/null 2>&1
}

close_sheet() {
  agent-device press 'role=button label="Close Choose"' >/dev/null 2>&1
  agent-device wait absent 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Title Sheet did not close"
  agent-device wait stable 500 10000 >/dev/null 2>&1
}

page_on_top() {
  agent-device wait "text=\"$1\"" 20000 >/dev/null 2>&1 || fail "$2"
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 || fail "the Web View has no Header title"
}

# What the sheet lists must be this, in this order.
expect_rows() {
  wait_until 25 "the sheet's rows" rows_are "$1" || fail "$2. Wanted:
$1
Got:
$(tab_rows)"
}
# Prints the rows when they differ, so wait_until can show them.
rows_are() { local got; got=$(tab_rows); [ "$got" = "$1" ] || { echo "$got"; return 1; }; }

echo "0/4  pages at this Mac's Tailscale address, two Mac Tabs and a Pane with a link"
ADDRESS=$(tailscale ip -4 2>/dev/null | head -1)
[ -n "$ADDRESS" ] || fail "this Mac has no Tailscale address: start Tailscale"
PORT=$(python3 -c 'import socket, sys; s = socket.socket(); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$ADDRESS")
BASE="http://$ADDRESS:$PORT"
mkdir -p "$ROOT/www"
for name in a mac; do
  printf '<!doctype html><title>E2E %s</title><meta name="viewport" content="width=device-width"><h1>link-%s-marker</h1>\n' "$name" "$name" \
    >"$ROOT/www/$name.html"
done
python3 -u -m http.server "$PORT" --bind "$ADDRESS" --directory "$ROOT/www" >"$ROOT/www.log" 2>&1 &
SERVER=$!
wait_until 5 "the page server answers" curl -s -o /dev/null "$BASE/a.html" || fail "the page server never answered"
LINK="$BASE/a.html"
MAC_TAB="$BASE/mac.html"
OTHER_TAB=https://example.com/
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true" || fail "could not reach the dev Host"
WINDOW=$(on_host "tmux display-message -p -t '$SESSION:0' '#{window_id}'")
on_host "tmux rename-window -t '$SESSION:0' $WINDOW_NAME" || fail "could not name $WINDOW"
stored-tabs "$WINDOW" 0 "$OTHER_TAB" "$MAC_TAB" || fail "could not store the Tabs of $WINDOW"
on_host "tmux send-keys -t '$PANE' 'clear; echo $LINK' Enter"
attach
echo "     serving $BASE, Mac Tabs $OTHER_TAB and $MAC_TAB, a link in the Pane"

read -r X0 Y0 WIDTH HEIGHT <<<"$(tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n.get('identifier') == 'surface-area':
        r = n['rect']; print(r['x'], r['y'], r['width'], r['height']); break
")"
[ -n "${HEIGHT:-}" ] || fail "no Surface area on screen"
read -r COLS ROWS <<<"$(on_host "tmux display-message -p -t '$PANE' '#{pane_width} #{pane_height}'")"
# The middle of a cell in the link's row, which is row 0 after `clear`.
TAP=$(python3 -c "
import sys
x0, y0, w, h, cols, rows, col, row = map(float, sys.argv[1:])
print(round(x0 + (col + 0.5) * w / cols), round(y0 + (row + 0.5) * h / rows))
" "$X0" "$Y0" "$WIDTH" "$HEIGHT" "$COLS" "$ROWS" 10 0)

echo "1/4  a tapped link is a Phone Tab, listed first, ahead of the Mac's Tabs"
# shellcheck disable=SC2086
agent-device press $TAP >/dev/null 2>&1
page_on_top "link-a-marker" "a tap on the link did not open its page"
open_sheet web-view-title
expect_rows "Tab $LINK|on this phone
Tab $OTHER_TAB|
Tab $MAC_TAB|" "the Phone Tab is not first, or a Mac Tab says it is open on the phone"
echo "     $LINK first, on this phone, then the two Mac Tabs"

echo "2/4  a Mac Tab opened on the phone moves up, and goes back down after Close Page"
# The Phone Tab's URL becomes a Mac Tab too, which the rows below show.
stored-tabs "$WINDOW" 0 "$OTHER_TAB" "$MAC_TAB" "$LINK" || fail "could not store the Tab $LINK"
agent-device press "label=\"Tab $MAC_TAB\"" >/dev/null 2>&1
page_on_top "link-mac-marker" "a tap on the Mac Tab did not open its page"
open_sheet web-view-title
expect_rows "Tab $LINK|on this phone, also on the Mac
Tab $MAC_TAB|on this phone, also on the Mac
Tab $OTHER_TAB|" "the Mac Tab did not move up after it opened on the phone"
close_sheet
agent-device press 'label="Close Page"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close Page did not go to the Terminal Screen"
open_sheet header-title
expect_rows "Tab $LINK|on this phone, also on the Mac
Tab $OTHER_TAB|
Tab $MAC_TAB|" "the Mac Tab did not go back down after Close Page"
close_sheet
echo "     $MAC_TAB went up with Tab $LINK, and back down"

echo "3/4  after an app restart the Phone Tab row is there, and a tap loads the page"
attach
open_sheet header-title
expect_rows "Tab $LINK|on this phone, also on the Mac
Tab $OTHER_TAB|
Tab $MAC_TAB|" "the Phone Tab is not listed after the restart"
agent-device press "label=\"Tab $LINK\"" >/dev/null 2>&1
page_on_top "link-a-marker" "a tap on the Phone Tab after the restart did not load its page"
echo "     the row stayed, and its page loaded again"

echo "4/4  Close Page on the Phone Tab: its URL is a Mac Tab again, last among them"
agent-device press 'label="Close Page"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close Page did not go to the Terminal Screen"
open_sheet header-title
expect_rows "Tab $OTHER_TAB|
Tab $MAC_TAB|
Tab $LINK|" "the Phone Tab is still marked after Close Page"
close_sheet

agent-device close >/dev/null 2>&1
echo
echo "PASS: the Title Sheet lists the pages open on the phone first, a URL that is also a"
echo "      Mac Tab once, a Mac Tab opened on the phone moves up and back down after"
echo "      Close Page, and a Phone Tab stays after an app restart."
