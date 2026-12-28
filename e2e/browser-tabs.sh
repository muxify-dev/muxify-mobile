#!/bin/bash
# e2e: seam:browser-tabs
# e2e proves: `src/browser/read-browser-tabs.ts` `src/browser/tabs.ts` `src/app/web-view.tsx` `src/components/page-options-menu.tsx` `src/browser/link-actions.ts` `src/components/title-sheet.tsx` `src/hooks/use-title-sheet.ts` `src/domain/title-rows.ts` `src/browser/tab-edits.ts` `src/domain/window-tabs.ts` `src/outbox/edit-lane.ts`
#
# The Title Sheet's Opened on Mac rows, and the Web View a tap on one opens.
#
# What this proves, against the sandbox's Session 0:
#
#   1  the Title Sheet lists every web Tab: an IPv4 address in
#      100.64.0.0/10, a *.ts.net name, a public site, and the Host-only Tabs
#      at localhost and at a private address on the Host's LAN, which load
#      through the Host (ADR 0062). It lists no Tab that is not a web page
#   2  the Tabs are those of the Window on screen: another Window's stored
#      Tabs are not listed
#   3  a tap on a Tab loads its page in the Web View, and the page's title is
#      the screen's title. Its Page Options ends with Settings, which opens
#      Settings over the page
#   4  Back from the Web View goes to Home with the Session still
#      attached, and the Session opened again has the page on top again; a
#      Window pick there goes to the Terminal Screen. Each way back to the
#      Terminal Screen is also the check on a crash: the Surface is freed and
#      built again, and a layer left over from the freed one took the app down
#      on about one Back in ten (see onSurfaceFreed in the libghostty patch)
#   5  a page that does not answer shows the reason, and Try again loads it
#      once it answers
#   6  a Host with no Browser for the Window shows no Opened on Mac section
#   7  a Tab that the Mac stores while the Title Sheet is open comes into it
#      with no new open, because the Host Server pushes the Tabs (ADR 0050).
#      Close in the long-press menu of its row closes it on the Host, and
#      leaves the Window's other Tab (ADR 0106)
#
# The Tabs are stored in the sandbox's tmux Window options as desktop Muxify
# stores them (`stored-tabs`, see e2e/sandbox.sh), and the app gets them from
# the sandbox's real `muxify server`, so no step talks to the Muxify app on this
# Mac. A stored Tab has no title yet, so each row is the Tab's address with no
# scheme (`addr`), until the phone opens the page and keeps its title. The
# page is real: a web server on this Mac's own Tailscale address, which the
# simulator reaches as a phone on the tailnet does. No step taps the public
# site's Tab, so the run does not need the internet.
#
# Step 3 runs a second time for this Mac's *.ts.net name when Tailscale gives
# it one that resolves. That page is plain http at a name, which iOS loads only
# with NSAllowsArbitraryLoadsInWebContent, so it is the check on that setting.
#
# Requires a configured .env.local, a booted simulator and Tailscale up on this Mac.
# Usage:  bash e2e/browser-tabs.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
SESSION=0
ROOT=$MUXIFY_E2E_ROOT
MARKER=browser-tabs-e2e-marker
PAGE_TITLE="E2E Tailscale page"
FAKE_NAME=e2e.tail0000.ts.net
WINDOW_NAME=browser-tabs-window

on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

# The name of a row with no title: its address without the scheme.
addr() { echo "${1#*://}"; }

SERVERS=
trap '[ -n "$SERVERS" ] && kill $SERVERS 2>/dev/null' EXIT

free_port() {
  python3 -c 'import socket, sys; s = socket.socket(); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$ADDRESS"
}

# Serves $ROOT/www at the Tailscale address on a port, and waits until it answers.
serve() {
  python3 -m http.server "$1" --bind "$ADDRESS" --directory "$ROOT/www" >/dev/null 2>&1 &
  SERVERS="$SERVERS $!"
  wait_until 5 "the page at the Tailscale address" curl -s -o /dev/null "http://$ADDRESS:$1/" \
    || fail "the page is not up at the Tailscale address"
}

# The centre of the Session's row on Home, "x y", or nothing when
# the snapshot has no row. agent-device's XCTest snapshot, which it falls back
# to under load, can leave the rows of that list out while they show; back()
# then presses the row where the attach saw it.
ROW=
row_place() {
  agent-device snapshot -i --json 2>/dev/null | python3 -c '
import json, sys
for n in json.load(sys.stdin)["data"]["nodes"]:
    if n.get("label") == sys.argv[1] and n.get("rect"):
        r = n["rect"]; print(int(r["x"] + r["width"] / 2), int(r["y"] + r["height"] / 2)); break' "Session $SESSION"
}

# The attach, with the Session's row read from Home on the way.
attach_noting_row() {
  host_screen_open "${device[@]}"
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  [ -n "$ROW" ] || ROW=$(row_place)
  session_open "$SESSION" "${device[@]}"
}

# A press during a push or a pop can be lost, so the screen stands still
# first, and a lost press is pressed again.
open_title_sheet() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  for _ in 1 2 3; do
    agent-device press 'id="header-title"' >/dev/null 2>&1
    agent-device wait 'label="Close Choose"' 3000 >/dev/null 2>&1 && return 0
  done
  fail "the Title Sheet never opened"
}

# The phone's Clients on the Session. A Listener, such as the Host Server's,
# asks for ignore-size and is no one's Client, as tmux-client.ts counts them.
clients() { on_host "tmux list-clients -t '$SESSION' -F '#{client_flags}'" | grep -vc ignore-size; }

# Back from the Web View to Home, then the Session again, whose
# Session Place has the page on top, then the Window in the Title Sheet, which
# goes to the Terminal Screen.
back() {
  agent-device press 'id="BackButton"' >/dev/null 2>&1
  agent-device wait 'label="Home view"' 8000 >/dev/null 2>&1 || fail "Back from the Web View did not go to Home"
  [ "$(clients)" = 1 ] || fail "the Session is not attached under Home after Back from the Web View"
  # Home's section shows while the pop still moves, and a press then is lost.
  if agent-device wait "label=\"Session $SESSION\"" 8000 >/dev/null 2>&1; then
    agent-device wait stable 500 8000 >/dev/null 2>&1
    agent-device press "role=button label=\"Session $SESSION\"" >/dev/null 2>&1 || fail "the row of Session $SESSION took no press"
  else
    [ -n "$ROW" ] || fail "Home has no row of Session $SESSION, and the attach saw none either"
    echo "the snapshot has no row of Session $SESSION; pressing it at $ROW, where the attach saw it"
    agent-device wait stable 500 8000 >/dev/null 2>&1
    # shellcheck disable=SC2086 # "x y", two arguments
    agent-device press $ROW >/dev/null 2>&1 || fail "the place of Session $SESSION's row took no press"
  fi
  agent-device wait "text=\"$MARKER\"" 20000 >/dev/null 2>&1 || fail "the Session opened again did not show its page"
  # A press on the Header while the push still moves is lost.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device press 'id="web-view-title"' >/dev/null 2>&1
  agent-device wait 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Web View's Title Sheet never opened"
  # A press on a sheet that still moves lands nowhere.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  # The list around the rows has the first Window's name too.
  agent-device press "role=button label=\"$WINDOW_NAME\"" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "the Window pick did not go to the Terminal Screen"
}

# Presses an Opened on Mac row, which has no title yet, and waits for its page, then goes Back to the Session.
open_tab() {
  # A press on a sheet that still moves lands nowhere.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  agent-device press "label=\"Tab $(addr "$1")\"" >/dev/null 2>&1
  agent-device wait "text=\"$MARKER\"" 20000 >/dev/null 2>&1 || fail "the Web View did not show the page of $1"
  agent-device wait "text=\"$PAGE_TITLE\"" 5000 >/dev/null 2>&1 \
    || fail "the Web View's title is not the page's title"
  [ "${2:-}" != options ] || page_options_end_with_settings
  back
}
# Page Options ends with Settings, which pushes Settings over the page, and Back returns to the page.
page_options_end_with_settings() {
  agent-device press 'label="Page Options"' >/dev/null 2>&1
  agent-device wait 'role=button label="Settings"' 5000 >/dev/null 2>&1 || fail "Page Options has no Settings"
  agent-device snapshot --json >"$ROOT/page-options.json" 2>/dev/null
  python3 - "$ROOT/page-options.json" <<'PY' || fail "Page Options does not end with Settings"
import json, sys
button = lambda n: n.get('kind') == 'button' or (n.get('type') or '').lower() == 'button'
labels = [node.get('label') for node in json.load(open(sys.argv[1]))['data']['nodes'] if button(node)]
items = [label for label in labels if label in ('Copy Link', 'Share…', 'Open in Safari', 'Settings')]
assert items == ['Copy Link', 'Share…', 'Open in Safari', 'Settings'], labels
PY
  agent-device press 'role=button label="Settings"' >/dev/null 2>&1
  agent-device wait 'role=button label="Logs"' 8000 >/dev/null 2>&1 || fail "Settings in Page Options did not open Settings"
  agent-device press 'id="BackButton"' >/dev/null 2>&1
  agent-device wait "text=\"$MARKER\"" 10000 >/dev/null 2>&1 || fail "Back from Settings did not return to the page"
  echo "     Page Options ends with Settings, and Back from Settings shows the page again"
}

echo "0/7  a page on this Mac's Tailscale address, and seven Tabs stored on the Host"
ADDRESS=$(tailscale ip -4 2>/dev/null | head -1)
[ -n "$ADDRESS" ] || fail "this Mac has no Tailscale address: start Tailscale"
NAME=$(tailscale status --json 2>/dev/null \
  | python3 -c 'import json, sys; print(json.load(sys.stdin)["Self"].get("DNSName", "").rstrip("."))')
python3 -c 'import socket, sys; socket.gethostbyname(sys.argv[1])' "${NAME:-none.invalid}" 2>/dev/null || NAME=
PORT=$(free_port)
DOWN_PORT=$(free_port)
mkdir -p "$ROOT/www"
printf '<!doctype html><title>%s</title><h1>%s</h1>\n' "$PAGE_TITLE" "$MARKER" >"$ROOT/www/index.html"
serve "$PORT"

BY_ADDRESS="http://$ADDRESS:$PORT/"
BY_NAME="http://${NAME:-$FAKE_NAME}:$PORT/"
DOWN="http://$ADDRESS:$DOWN_PORT/"
PUBLIC=https://example.com/
OTHER_WINDOW_TAB=https://other-window.example.com/
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true" || fail "could not reach the dev Host"
WINDOW=$(on_host "tmux display-message -p -t '$SESSION:0' '#{window_id}'")
on_host "tmux rename-window -t '$SESSION:0' $WINDOW_NAME" || fail "could not name $WINDOW"
stored-tabs "$WINDOW" 1 http://localhost:3000/ "$BY_ADDRESS" "$BY_NAME" "$PUBLIC" "$DOWN" http://192.168.1.10:8080/ about:blank \
  || fail "could not store the Tabs of $WINDOW"
# A second Window, behind the first, whose Tab the Title Sheet must not list.
OTHER=$(on_host "tmux new-window -d -P -F '#{window_id}' -t '$SESSION:'") || fail "could not add a second Window"
stored-tabs "$OTHER" 0 "$OTHER_WINDOW_TAB" || fail "could not store the Tabs of $OTHER"
attach_noting_row

echo "1/7  the Title Sheet lists every web Tab, and no other"
open_title_sheet
agent-device wait "label=\"Tab $(addr "$BY_ADDRESS")\"" 15000 >/dev/null 2>&1 \
  || fail "the Title Sheet does not list the Tab at the Tailscale address"
agent-device is exists "label=\"Tab $(addr "$BY_NAME")\"" >/dev/null 2>&1 \
  || fail "the Title Sheet does not list the Tab at the *.ts.net name"
agent-device is exists 'text="Opened on Mac"' >/dev/null 2>&1 || fail "the Tabs have no Opened on Mac header"
agent-device is exists 'text="Phone tabs"' >/dev/null 2>&1 && fail "the sheet shows Phone tabs before the phone opened a page"
agent-device is exists "label=\"Tab $(addr "$PUBLIC")\"" >/dev/null 2>&1 \
  || fail "the Title Sheet does not list the Tab at a public site"
agent-device is exists 'label="Tab localhost:3000/"' >/dev/null 2>&1 \
  || fail "the Title Sheet does not list the Host-only Tab at localhost"
agent-device is exists 'label="Tab 192.168.1.10:8080/"' >/dev/null 2>&1 \
  || fail "the Title Sheet does not list the Host-only Tab at a LAN address"
agent-device is exists 'label="Tab about:blank"' >/dev/null 2>&1 && fail "the Title Sheet lists a Tab that is not a web page"
echo "     every web Tab listed, localhost and the LAN address too; about:blank left out"

echo "2/7  the Tabs are those of the Window on screen"
agent-device is exists "label=\"Tab $(addr "$OTHER_WINDOW_TAB")\"" >/dev/null 2>&1 \
  && fail "the Title Sheet lists a Tab of $OTHER, which is not on screen"
grep -q "^browser tabs" "$ROOT/browser-calls" 2>/dev/null && fail "the app ran \`muxify browser tabs\`"
echo "     the Tabs of $WINDOW, from the Host Server, and none of $OTHER"

echo "3/7  a tap on a Tab loads its page in the Web View, whose Page Options ends with Settings"
open_tab "$BY_ADDRESS" options
echo "     http://<Tailscale address>:$PORT/ loaded, with its title"
if [ -n "$NAME" ]; then
  open_title_sheet
  agent-device wait "label=\"Tab $NAME:$PORT/\"" 15000 >/dev/null 2>&1 \
    || fail "the Title Sheet does not list the Tab at the *.ts.net name the second time"
  open_tab "http://$NAME:$PORT/"
  echo "     http://<this Mac>.ts.net:$PORT/ loaded too: plain http at a name"
else
  echo "     SKIP: this Mac has no *.ts.net name that resolves, so plain http at a name is not checked"
fi

echo "4/7  Back went to Home, and the Session stayed attached"
CLIENTS=$(clients)
[ "$CLIENTS" = 1 ] || fail "the Host has $CLIENTS Client(s) on Session $SESSION after the Web View, not 1"
echo "     one Client on the Host, as before"

echo "5/7  a page that does not answer shows the reason, and Try again loads it"
open_title_sheet
agent-device wait "label=\"Tab $(addr "$DOWN")\"" 15000 >/dev/null 2>&1 || fail "the Title Sheet does not list the page that is down"
# A press on a sheet that still moves lands nowhere.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press "label=\"Tab $(addr "$DOWN")\"" >/dev/null 2>&1
agent-device wait 'label="Try again"' 20000 >/dev/null 2>&1 || fail "the Web View did not say that the page is down"
# A tailnet page loads through the Host (ADR 0062), and the SSH forward takes
# the connection before the Host dials the port, so WebKit sees it drop.
agent-device is exists 'label="The network connection was lost."' >/dev/null 2>&1 \
  || agent-device is exists 'label="Could not connect to the server."' >/dev/null 2>&1 \
  || fail "the Web View does not give the reason"
serve "$DOWN_PORT"
agent-device press 'label="Try again"' >/dev/null 2>&1
agent-device wait "text=\"$MARKER\"" 20000 >/dev/null 2>&1 || fail "Try again did not load the page"
agent-device is exists 'label="Try again"' >/dev/null 2>&1 && fail "the reason is still over the loaded page"
back
echo "     the reason, then the page"

echo "6/7  a Window with no Browser shows no Opened on Mac, and the pages the phone opened stay"
stored-tabs "$WINDOW" || fail "could not remove the Tabs of $WINDOW"
open_title_sheet
# The sheet can open on the Tabs it last had, until the Host Server's push of none comes.
agent-device wait absent 'text="Opened on Mac"' 15000 >/dev/null 2>&1 || fail "the Title Sheet still shows Opened on Mac"
agent-device is exists 'label="Tab localhost:3000/"' >/dev/null 2>&1 && fail "the Title Sheet still lists a Mac Tab"
# A Mac Tab opened on the phone is a Phone Tab (ADR 0068): the Mac's change does not close it.
agent-device is exists 'text="Phone tabs"' >/dev/null 2>&1 || fail "the pages the phone opened left with the Mac's Tabs"
agent-device is exists 'label="Close Choose"' >/dev/null 2>&1 || fail "the Title Sheet closed"

echo "7/7  a Tab stored while the Title Sheet is open comes into it, and Close in its long-press menu closes it on the Host"
KEPT=http://localhost:3000/
stored-tabs "$WINDOW" 0 "$PUBLIC" "$KEPT" || fail "could not store a Tab of $WINDOW"
agent-device wait "label=\"Tab $(addr "$PUBLIC")\"" 15000 >/dev/null 2>&1 || fail "the open Title Sheet did not get the Tab that the Mac stored"
# A press on a sheet that still moves lands nowhere.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device longpress "label=\"Tab $(addr "$PUBLIC")\"" 1000 >/dev/null 2>&1 || fail "the Tab's row took no long press"
agent-device wait "label=\"Close $(addr "$PUBLIC")\"" 8000 >/dev/null 2>&1 || fail "the long-press menu of an Opened on Mac row has no Close"
agent-device press "label=\"Close $(addr "$PUBLIC")\"" >/dev/null 2>&1
agent-device wait absent "label=\"Tab $(addr "$PUBLIC")\"" 8000 >/dev/null 2>&1 || fail "the closed Tab is still in the Title Sheet"
only_kept() { [ "$(on_host "tmux show-options -wqv -t '$WINDOW' @muxify_tabs")" = "$KEPT" ]; }
wait_until 10 "the Host to close the Tab" only_kept || fail "the Host's Tabs of $WINDOW are not only $KEPT"
agent-device is exists "label=\"Tab $(addr "$KEPT")\"" >/dev/null 2>&1 || fail "Close took the Window's other Tab too"
echo "     the closed Tab left the sheet and the Host, and the other one stayed"
agent-device press 'label="Close Choose"' >/dev/null 2>&1

agent-device close >/dev/null 2>&1
echo
echo "PASS: the Title Sheet lists the Window's web Browser Tabs and no other,"
echo "      a tap loads the page in the Web View with the"
echo "      page's title, Back goes to Home with the Session attached"
echo "      and the Session opened again shows the page again, a page that is down"
echo "      shows the reason and loads on Try again, and a Window with no Browser"
echo "      has no Opened on Mac section, and a Tab stored while the sheet is open"
echo "      comes into it, and its Close closes it on the Host."
