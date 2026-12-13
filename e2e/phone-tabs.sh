#!/bin/bash
# e2e: seam:browser-tabs
# e2e proves: `src/domain/window-pages.ts` `src/browser/match-key.ts` `src/browser/close-phone-tab.ts` `src/hooks/use-open-pages.ts` `src/browser/tabs.ts` `src/storage/device-store.ts`
#
# The Title Sheet lists Phone tabs and Opened on Mac apart, the phone keeps
# its Phone Tabs and the titles it saw after an app restart, and Close in the
# sheet closes a Phone Tab (ADR 0056, ADR 0068).
#
# What this proves, against the sandbox's Session 0:
#
#   1  a link tapped in the Pane opens a Phone Tab, which the Title Sheet lists
#      under Phone tabs with its page's title, and the Mac's Tabs under Opened
#      on Mac, by address
#   2  after an app restart the Phone Tab row is still there, and a tap on it
#      loads the page. Its URL is a Mac Tab now too, so its row says "also
#      opened on Mac". A Mac Tab that the phone opened and closed once has the
#      title the phone saw
#   3  Close in the row's long-press menu closes the Phone Tab: its URL is a
#      Mac Tab again, last in Opened on Mac, with the title the phone saw
#
# Jest proves the rows' logic: the match key, the order, a Phone Tab of
# another Window, the swipe with no full swipe (src/domain/window-pages.test.ts,
# src/components/title-sheet.test.tsx, src/hooks/use-title-sheet-drawer.test.tsx).
#
# A row of a page is `Tab <title or address>`. Where the page is open is the
# row's value: "on this phone", and ", also opened on Mac". No value: a Mac
# Tab.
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
. "$(dirname "$0")/lib/attach.sh"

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

# One fact about the screen from the accessibility tree.
tree() { agent-device snapshot --json 2>/dev/null | python3 -c "$1"; }

# The page rows of the Title Sheet in the order they are on screen, as
# `label|value`, one to a line. The sheet is a SwiftUI List: a row is a cell
# with a button in it, which has the value. The snapshot leaves out a label
# that is the same as its parent's, so the label is on the cell, or on the
# button when the cell has none.
tab_rows() {
  tree "
import json, sys
nodes = json.load(sys.stdin)['data']['nodes']
tab = lambda n: (n.get('label') or '').startswith('Tab ')
def inside(n, cell):
    r, c = n['rect'], cell['rect']
    x, y = r['x'] + r['width'] / 2, r['y'] + r['height'] / 2
    return c['x'] <= x <= c['x'] + c['width'] and c['y'] <= y <= c['y'] + c['height']
cells = [n for n in nodes if n.get('type') == 'Cell' and tab(n)]
buttons = [n for n in nodes if n.get('type') == 'Button']
rows = []
for cell in cells:
    button = next((b for b in buttons if inside(b, cell)), {})
    rows.append((cell['rect']['y'], cell['label'], button.get('value') or ''))
for button in buttons:
    if tab(button) and not any(inside(button, cell) for cell in cells):
        rows.append((button['rect']['y'], button['label'], button.get('value') or ''))
for _, label, value in sorted(rows):
    print(label + '|' + value)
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

echo "0/3  pages at this Mac's Tailscale address, two Mac Tabs and a Pane with a link"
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
attach_session "$SESSION" "${device[@]}"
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

echo "1/3  a tapped link is a Phone Tab, under Phone tabs, and the Mac's Tabs under Opened on Mac"
# shellcheck disable=SC2086
agent-device press $TAP >/dev/null 2>&1
page_on_top "link-a-marker" "a tap on the link did not open its page"
# The sheet reads the titles the phone saw when it opens, so the page has its title first, as the Header shows it.
agent-device wait 'text="E2E a"' 15000 >/dev/null 2>&1 || fail "the Header never showed the page's title"
open_sheet web-view-title
expect_rows "Tab E2E a|on this phone
Tab ${OTHER_TAB#*://}|
Tab ${MAC_TAB#*://}|" "the Phone Tab is not first with its title, or a Mac Tab says it is open on the phone"
agent-device is exists 'text="Phone tabs"' >/dev/null 2>&1 || fail "the sheet has no Phone tabs header"
agent-device is exists 'text="Opened on Mac"' >/dev/null 2>&1 || fail "the sheet has no Opened on Mac header"
echo "     E2E a under Phone tabs, then the two Mac Tabs under Opened on Mac"
# The Phone Tab's URL becomes a Mac Tab too, which the rows after the restart show.
stored-tabs "$WINDOW" 0 "$OTHER_TAB" "$MAC_TAB" "$LINK" || fail "could not store the Tab $LINK"
# The restart below must open the Terminal, so the Window's Place must have no
# Tab. Close Page on the Mac Tab, which opened as a Phone Tab, leaves it so,
# keeps the first Phone Tab, and leaves the title the phone saw.
agent-device press "label=\"Tab ${MAC_TAB#*://}\"" >/dev/null 2>&1
page_on_top "link-mac-marker" "a tap on the Mac Tab did not open its page"
agent-device wait 'text="E2E mac"' 15000 >/dev/null 2>&1 || fail "the Header never showed the Mac Tab's title"
agent-device press 'label="Close Page"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close Page did not go to the Terminal Screen"

echo "2/3  after an app restart the Phone Tab row is there, and a tap loads the page"
attach_session "$SESSION" "${device[@]}"
open_sheet header-title
expect_rows "Tab E2E a|on this phone, also opened on Mac
Tab ${OTHER_TAB#*://}|
Tab E2E mac|" "the Phone Tab, or a title the phone saw, is not there after the restart"
agent-device press 'label="Tab E2E a"' >/dev/null 2>&1
page_on_top "link-a-marker" "a tap on the Phone Tab after the restart did not load its page"
echo "     the row stayed, and its page loaded again"

echo "3/3  Close in the sheet closes the Phone Tab: its URL is a Mac Tab again, last in Opened on Mac"
open_sheet web-view-title
agent-device longpress 'label="Tab E2E a"' >/dev/null 2>&1
agent-device wait 'label="Close E2E a"' 8000 >/dev/null 2>&1 || fail "the Phone tabs row has no Close in its long-press menu"
agent-device press 'label="Close E2E a"' >/dev/null 2>&1
# The Web View showed the page that closed, so the Terminal Screen takes its place.
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close of the page on screen did not go to the Terminal Screen"
open_sheet header-title
expect_rows "Tab ${OTHER_TAB#*://}|
Tab E2E mac|
Tab E2E a|" "the Phone Tab is still listed after Close"
agent-device is exists 'text="Phone tabs"' >/dev/null 2>&1 && fail "Phone tabs still has a header with no rows"
close_sheet

agent-device close >/dev/null 2>&1
echo
echo "PASS: the Title Sheet lists Phone tabs and Opened on Mac apart, a URL that is also a"
echo "      Mac Tab once, a Phone Tab and the titles the phone saw stay after an app"
echo "      restart, and Close in the sheet closes a Phone Tab."
