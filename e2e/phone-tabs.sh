#!/bin/bash
# e2e: seam:browser-tabs
# e2e proves: `src/domain/window-pages.ts` `src/browser/match-key.ts` `src/browser/tab-sync.ts` `src/browser/tab-edits.ts` `src/hooks/use-open-pages.ts` `src/browser/tabs.ts` `src/storage/device-store.ts`
#
# A page on the phone is a Tab of its Window (ADR 0107), and the phone keeps
# its page and the titles it saw after an app restart (ADR 0056).
#
# What this proves, against the sandbox's Session 0:
#
#   1  a link tapped in the Pane becomes the last Tab of the Window on the
#      Host, which still shows the Tab it showed. The Title Sheet lists it with
#      the others, in the Browser's order. A link followed on the page moves the
#      Tab, and Close Page closes a Tab on the Host
#   2  after an app restart the Tab is still on the phone, and a tap on it
#      loads the page where it was left
#   3  Close in the row's long-press menu closes the Tab on the Host, and the
#      page on screen goes
#   4  a remote close leaves the page visible until you leave
#   5  Select closes two Tabs on the Host in one step, and Undo brings both
#      back there, in their places (ADR 0108)
#
# Jest proves the rows' logic: the match key, the order, a Phone Tab of
# another Window (src/domain/window-pages.test.ts,
# src/components/title-sheet.test.tsx, src/hooks/use-title-sheet-drawer.test.tsx).
#
# A row of a page is `Tab <title or address>`. The value of a row whose page is
# loaded on the phone is "on this phone".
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
  # A wait, because `is exists` can answer from the read that found the page's text.
  agent-device wait 'id="web-view-title"' 8000 >/dev/null 2>&1 || fail "the Web View has no Header title"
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

echo "0/5  pages at this Mac's Tailscale address, two Tabs of the Window and a Pane with a link"
ADDRESS=$(tailscale ip -4 2>/dev/null | head -1)
[ -n "$ADDRESS" ] || fail "this Mac has no Tailscale address: start Tailscale"
PORT=$(python3 -c 'import socket, sys; s = socket.socket(); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$ADDRESS")
BASE="http://$ADDRESS:$PORT"
mkdir -p "$ROOT/www"
for name in a b mac; do
  printf '<!doctype html><title>E2E %s</title><meta name="viewport" content="width=device-width"><h1>link-%s-marker</h1><p><a href="b.html">follow-to-b</a>\n' "$name" "$name" \
    >"$ROOT/www/$name.html"
done
python3 -u -m http.server "$PORT" --bind "$ADDRESS" --directory "$ROOT/www" >"$ROOT/www.log" 2>&1 &
SERVER=$!
wait_until 5 "the page server answers" curl -s -o /dev/null "$BASE/a.html" || fail "the page server never answered"
LINK="$BASE/a.html"
NEXT="$BASE/b.html"
MAC_TAB="$BASE/mac.html"
OTHER_TAB=https://example.com/
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true" || fail "could not reach the dev Host"
WINDOW=$(on_host "tmux display-message -p -t '$SESSION:0' '#{window_id}'")
on_host "tmux rename-window -t '$SESSION:0' $WINDOW_NAME" || fail "could not name $WINDOW"
stored-tabs "$WINDOW" 0 "$OTHER_TAB" "$MAC_TAB" || fail "could not store the Tabs of $WINDOW"
on_host "tmux send-keys -t '$PANE' 'clear; echo $LINK' Enter"
attach_session "$SESSION" "${device[@]}"
echo "     serving $BASE, the Tabs $OTHER_TAB and $MAC_TAB, a link in the Pane"

# Whether the Window's Tabs on the Host are these, in this order.
host_tabs() { on_host "tmux show-options -wqv -t '$WINDOW' @muxify_tabs"; }
host_has() { local got; got=$(host_tabs | tr -s ' \n' ' ' | sed 's/ $//'); [ "$got" = "$*" ] || { echo "$got"; return 1; }; }
expect_host() { local what=$1; shift; wait_until 15 "$what" host_has "$@" || fail "$what: the Host has $(host_tabs | tr '\n' ' ')"; }

read -r X0 Y0 WIDTH HEIGHT <<<"$(tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n.get('identifier') == 'surface-area':
        r = n['rect']; print(r['x'], r['y'], r['width'], r['height']); break
")"
[ -n "${HEIGHT:-}" ] || fail "no Surface area on screen"
# Taps the middle of a cell in the link. A resize of the Pane moves the lines, so the row is read before each tap.
press_link() {
  local row cols rows
  row=$(on_host "tmux capture-pane -p -t '$PANE' | grep -n -m 1 -x -F '$LINK' | cut -d: -f1")
  [ -n "$row" ] || fail "the link is not on the Pane's screen: $(on_host "tmux capture-pane -p -t '$PANE'" | head -5)"
  read -r cols rows <<<"$(on_host "tmux display-message -p -t '$PANE' '#{pane_width} #{pane_height}'")"
  # shellcheck disable=SC2046
  agent-device press $(python3 -c "
import sys
x0, y0, w, h, cols, rows, col, row = map(float, sys.argv[1:])
print(round(x0 + (col + 0.5) * w / cols), round(y0 + (row + 0.5) * h / rows))
" "$X0" "$Y0" "$WIDTH" "$HEIGHT" "$cols" "$rows" 10 "$((row - 1))") >/dev/null 2>&1
}

echo "1/5  a tapped link is a Tab of the Window, a link on the page moves it, and Close Page closes a Tab"
SHOWN=$(on_host "tmux show-options -wqv -t '$WINDOW' @muxify_active_tab")
press_link
page_on_top "link-a-marker" "a tap on the link did not open its page"
agent-device wait 'text="E2E a"' 15000 >/dev/null 2>&1 || fail "the Header never showed the page's title"
expect_host "the page of the phone to be the last Tab" "$OTHER_TAB" "$MAC_TAB" "$LINK"
[ "$(on_host "tmux show-options -wqv -t '$WINDOW' @muxify_active_tab")" = "$SHOWN" ] || fail "a page opened on the phone changed the Tab that the Browser shows"
open_sheet web-view-title
expect_rows "Tab ${OTHER_TAB#*://}|
Tab ${MAC_TAB#*://}|
Tab E2E a|on this phone" "the sheet does not list the Window's three Tabs in the Browser's order"
agent-device is exists 'text="Tabs"' >/dev/null 2>&1 || fail "the sheet has no Tabs header"
echo "     three Tabs in one list, and the Browser shows the Tab it showed"
close_sheet
agent-device press 'label="follow-to-b"' >/dev/null 2>&1
page_on_top "link-b-marker" "the link on the page did not load"
expect_host "the Tab to move with the page" "$OTHER_TAB" "$MAC_TAB" "$NEXT"
echo "     a link followed on the phone moved the Tab"
# The restart below must open the Terminal, so the Window's Place must have no Tab. Close Page leaves it so.
open_sheet web-view-title
agent-device press "label=\"Tab ${MAC_TAB#*://}\"" >/dev/null 2>&1
page_on_top "link-mac-marker" "a tap on a Tab that is not on the phone did not open its page"
agent-device press 'label="Close Page"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close Page did not go to the Terminal Screen"
expect_host "Close Page to close the Tab" "$OTHER_TAB" "$NEXT"
echo "     Close Page closed the Tab on the Host"

echo "2/5  after an app restart the Tab is on the phone, and a tap loads the page where it was left"
attach_session "$SESSION" "${device[@]}"
open_sheet header-title
expect_rows "Tab ${OTHER_TAB#*://}|
Tab E2E b|on this phone" "the Tab, or its title, is not there after the restart"
agent-device press 'label="Tab E2E b"' >/dev/null 2>&1
page_on_top "link-b-marker" "a tap on the Tab after the restart did not load its page"
echo "     the row stayed, and its page loaded again"

echo "3/5  Close in the sheet closes the Tab on the Host, and the page on screen goes"
open_sheet web-view-title
agent-device longpress 'label="Tab E2E b"' >/dev/null 2>&1
agent-device wait 'label="Close E2E b"' 8000 >/dev/null 2>&1 || fail "the row has no Close in its long-press menu"
agent-device press 'label="Close E2E b"' >/dev/null 2>&1
# The Web View showed the page that closed, so the Terminal Screen takes its place.
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close of the page on screen did not go to the Terminal Screen"
expect_host "Close to close the Tab" "$OTHER_TAB"
open_sheet header-title
expect_rows "Tab ${OTHER_TAB#*://}|" "the closed Tab is still listed"
close_sheet
echo "     the Tab left the Host, the sheet and the screen"

echo "4/5  a remote close leaves the page visible until you leave"
press_link
page_on_top "link-a-marker" "a second tap on the link did not open its page"
expect_host "the page to be a Tab again" "$OTHER_TAB" "$LINK"
stored-tabs "$WINDOW" 0 "$OTHER_TAB" || fail "could not close the Tab $LINK"
agent-device wait 'label="Closed · Open again"' 20000 >/dev/null 2>&1 || fail "the title did not report the remote close"
page_on_top "link-a-marker" "the remote close removed the page"
expect_host "the Tab to stay closed while its page is visible" "$OTHER_TAB"
agent-device press 'label="Close Page"' >/dev/null 2>&1 || fail "cannot leave the closed Tab"
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Close Page did not return to the Terminal Screen"
open_sheet header-title
expect_rows "Tab ${OTHER_TAB#*://}|" "the Tab that another client closed is still listed"
close_sheet
expect_host "the closed Tab to stay closed" "$OTHER_TAB"
echo "     the page went, and the phone did not open it again"

echo "5/5  Select closes two Tabs in one step, and Undo brings them back"
stored-tabs "$WINDOW" 0 "$MAC_TAB" "$OTHER_TAB" "$NEXT" || fail "could not store three Tabs"
open_sheet header-title
ALL_ROWS="Tab E2E mac|
Tab ${OTHER_TAB#*://}|
Tab E2E b|"
expect_rows "$ALL_ROWS" "the sheet does not list the three Tabs"
agent-device press 'label="Select Tabs"' >/dev/null 2>&1
agent-device wait 'label="Done Selecting"' 8000 >/dev/null 2>&1 || fail "Select did not start"
agent-device press 'label="Tab E2E mac"' >/dev/null 2>&1
agent-device press 'label="Tab E2E b"' >/dev/null 2>&1
expect_rows "Tab E2E mac|selected
Tab ${OTHER_TAB#*://}|
Tab E2E b|selected" "the two Tabs are not checked"
agent-device press 'label="Close 2 Tabs"' >/dev/null 2>&1
expect_host "Close 2 Tabs to close both" "$OTHER_TAB"
expect_rows "Tab ${OTHER_TAB#*://}|" "a closed Tab is still listed"
agent-device wait 'text="Closed 2 Tabs"' 8000 >/dev/null 2>&1 || fail "no row says that two Tabs are closed"
agent-device press 'label="Undo closing E2E mac"' >/dev/null 2>&1
expect_host "Undo to bring both Tabs back to their places" "$MAC_TAB" "$OTHER_TAB" "$NEXT"
expect_rows "$ALL_ROWS" "Undo did not bring the rows back"
close_sheet
echo "     two Tabs closed in one step, and one Undo brought them back"

agent-device close >/dev/null 2>&1
echo
echo "PASS: a link opened on the phone is a Tab of its Window, a link followed there moves"
echo "      it, a Tab and its page stay after an app restart, and a close on the phone or"
echo "      on another client closes the Tab on both. Select closes many, and Undo brings"
echo "      them back."
