#!/bin/bash
# e2e: journey:place
# e2e proves: `src/topics/open-topic.ts` `src/topics/visit.ts` `src/browser/place-tab-route.ts` `src/hooks/use-route-session.ts` `src/hooks/use-open-pages.ts` `src/domain/reconnect.ts`
#
# The Topic Place: a Topic opened again on the phone is where it was left, a
# Browser Tab included, and the Web View reaches the Topics list.
#
# What this proves, against two Topics in the sandbox:
#
#   1  a Topic opens from Home, and a Tab picked in the Title Sheet
#      loads its page in the Web View, under the Topic's title
#   2  the Web View's title opens the Title Sheet, and its Topics list opens
#      another Topic on the Terminal Screen
#   3  the first Topic opened again from Home has its Web View on
#      top again, with the same page, in the Window the phone was in,
#      although the Mac moved tmux's active Window meanwhile
#   4  after a relaunch, the Topic opened from Home, with no Attach
#      up, has its page on top with no Terminal Screen first: one Client
#      attaches, it is in the Place's Window, and the tmux Window keeps its
#      size, because no Surface has said one
#   5  a slow cold start leaves Home open until a tap restores the same page
#   6  a Window picked in the Web View's Title Sheet goes to the Terminal
#      Screen, which gives the tmux Window the phone's size, and the Topic
#      opened again is on that Window, with no page
#   7  a Tab closed on the Mac keeps its page until Back. The reopened
#      Topic shows its Pane (ADR 0107)
#
# Steps 4 and 5 run over a slow link (e2e/slow-launch.sh), so that a Terminal
# Screen mounted under the page would have its grid before the Attach is up,
# and they read the app's own log: no Terminal Screen opened, and no size went
# to tmux, while only the page was shown.
#
# The Tabs are stored in the sandbox's tmux Window options as desktop Muxify
# stores them (`stored-tabs`, see e2e/sandbox.sh), and the app gets them from
# the sandbox's real `muxify server`: no step talks to the Muxify app on this
# Mac. A stored Tab has no title yet, so its row is its address. The page is
# served at this Mac's Tailscale address, as in e2e/browser-tabs.sh.
#
# Requires a configured .env.local, a booted simulator and Tailscale up on this Mac.
# Usage:  bash e2e/topic-place.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ROOT=$MUXIFY_E2E_ROOT
MARKER=topic-place-e2e-marker
PAGE_TITLE="E2E Topic Place page"
TOPIC="e2e Place Topic"
OTHER="e2e Other Topic"

on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

TAB_TITLE="$PAGE_TITLE"
# The Tab's row in the Title Sheet. It is named by the page's title once the
# phone has seen it, and by its address without the scheme before (ADR 0068).
tab_label() {
  local label
  for label in "Tab $TAB_TITLE" "Tab ${URL#*://}"; do
    agent-device is exists "label=\"$label\"" >/dev/null 2>&1 && { echo "$label"; return 0; }
  done
  return 1
}
# Waits for the Tab's row and presses it, or fails with $1. The Phone Tab of the
# page has the same label as the Mac's Tab, so it presses the first row by its
# place on screen: a label that two rows have presses nothing.
press_tab_row() {
  local label at
  wait_until 15 "the Tab's row" tab_label || fail "$1"
  label=$(tab_label)
  at=$(agent-device snapshot --json 2>/dev/null | LABEL="$label" python3 -c "
import json, os, sys
nodes = [n for n in json.load(sys.stdin)['data']['nodes'] if n.get('label') == os.environ['LABEL'] and n.get('rect')]
r = min(nodes, key=lambda n: n['rect']['y'])['rect']
print(int(r['x'] + r['width'] / 2), int(r['y'] + r['height'] / 2))
") || fail "$1"
  agent-device press $at >/dev/null 2>&1
}

. "$(dirname "$0")/slow-launch.sh"
SERVER=
trap '[ -n "$SERVER" ] && kill $SERVER 2>/dev/null; [ -n "$RELAY" ] && kill $RELAY 2>/dev/null' EXIT

topic_new() {
  muxify topic new "$1" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])'
}

add_session() {
  mkdir -p "$ROOT/$2"
  muxify topic add-session "$ROOT/$2" --topic "$1" --json \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["session_name"])'
}

# The Tabs stored for every Window on the Host: the page and a public site, or
# the public site only.
tabs() {
  for window in $(on_host "tmux list-windows -a -F '#{window_id}'"); do
    if [ -n "$1" ]; then
      stored-tabs "$window" 0 "$1" https://example.com/
    else
      stored-tabs "$window" 0 https://example.com/
    fi || fail "could not store the Tabs of $window"
  done
}

# A press during a push or a pop can be lost, so the screen stands still
# first, and a lost press is pressed again.
open_title_sheet() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  for _ in 1 2 3; do
    agent-device press "id=\"$1\"" >/dev/null 2>&1
    if agent-device wait 'label="Close Choose"' 3000 >/dev/null 2>&1; then
      # A press on a sheet that still moves lands nowhere.
      agent-device wait stable 500 8000 >/dev/null 2>&1
      return 0
    fi
  done
  fail "the Title Sheet never opened from $1"
}

# Opens a Topic card on Home and waits for its Session.
open_topic() {
  agent-device wait 'label="Home view"' 15000 >/dev/null 2>&1 || fail "Home is not on top"
  agent-device wait "label=\"Topic $1\"" 15000 >/dev/null 2>&1 || fail "Home does not list $1"
  agent-device press "role=button label=\"Topic $1\"" >/dev/null 2>&1
  agent-device wait 'id="topic-title"' 20000 >/dev/null 2>&1 || fail "$1 did not attach"
}

page_on_top() {
  agent-device wait "text=\"$MARKER\"" 20000 >/dev/null 2>&1 || fail "$1"
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 || fail "the Web View has no Header title"
}

# A size that no phone has, for both Windows of the Topic's Session, which a
# Client with no size leaves as it is. resize-window sets window-size to
# manual, so that is unset again.
MAC_SIZE=123x41
window_now() { on_host "tmux display-message -p -t '$TOPIC_SESSION' '#{window_index}'"; }
in_window() { [ "$(window_now)" = "$1" ]; }
window_size() { on_host "tmux display-message -p -t '$TOPIC_SESSION:$1' '#{window_width}x#{window_height}'"; }
phone_sized() { [ "$(window_size "$1")" != "$MAC_SIZE" ]; }
mac_sized() {
  for window in 0 1; do
    on_host "tmux resize-window -t '$TOPIC_SESSION:$window' -x 123 -y 41 && tmux set-option -w -t '$TOPIC_SESSION:$window' -u window-size" \
      || fail "could not size Window $window"
    [ "$(window_size $window)" = "$MAC_SIZE" ] || fail "Window $window is $(window_size $window), not $MAC_SIZE"
  done
}
# The phone's Clients on the Session. A Listener, such as the Host Server's,
# asks for ignore-size and is no one's Client, as tmux-client.ts counts them.
clients() { on_host "tmux list-clients -t '$TOPIC_SESSION' -F '#{client_flags}'" | grep -vc ignore-size; }
one_client() { [ "$(clients)" = 1 ]; }

# The page is on top of a fresh Attach of the Topic, and no Terminal Screen has
# been under it: one Client, Window 0, and Window 0 at the size it had.
fresh_page() {
  page_on_top "$1"
  agent-device is exists 'id="pane-command"' >/dev/null 2>&1 && fail "a Terminal Screen is on screen under the page"
  wait_until 10 "one Client on the Topic's Session" one_client \
    || fail "the Topic's Session has $(clients) Clients, not 1, with the page on top"
  # The Attach restores the Place after it attaches.
  wait_until 10 "Window 0 of the Place" in_window 0 \
    || fail "the Topic is in Window $(window_now), not in Window 0 of its Place"
  # absence: no Terminal Screen under the page sizes the Window once the Attach is up
  sleep 3
  page_first "the app's log says the phone showed a Terminal Screen or sized the Window with only the page on top"
  [ "$(window_size 0)" = "$MAC_SIZE" ] || fail "Window 0 is $(window_size 0): the phone sized it with only the page on top"
  [ "$(relayed)" -gt "$RELAYED_BEFORE" ] || fail "no Connection went through the slow relay"
}

# Back from the Terminal Screen or the Web View goes to Home: back_to_home.
echo "0/7  two Topics, the first with two Windows, and a page at this Mac's Tailscale address"
ADDRESS=$(tailscale ip -4 2>/dev/null | head -1)
[ -n "$ADDRESS" ] || fail "this Mac has no Tailscale address: start Tailscale"
PORT=$(python3 -c 'import socket, sys; s = socket.socket(); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$ADDRESS")
URL="http://$ADDRESS:$PORT/"
mkdir -p "$ROOT/www"
printf '<!doctype html><title>%s</title><h1>%s</h1>\n' "$PAGE_TITLE" "$MARKER" >"$ROOT/www/index.html"
python3 -m http.server "$PORT" --bind "$ADDRESS" --directory "$ROOT/www" >/dev/null 2>&1 &
SERVER=$!
wait_until 5 "the page at the Tailscale address" curl -s -o /dev/null "$URL" \
  || fail "the page is not up at the Tailscale address"

python3 - "$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
records = json.load(open(path.replace("muxify-settings.json", "muxify-records.json")))
settings["chooserListPreferences"] = {host["id"]: ["windows", "topics"] for host in records["hosts"]}
json.dump(settings, open(path, "w"))
PY
TOPIC_ID=$(topic_new "$TOPIC") || fail "could not make $TOPIC"
TOPIC_SESSION=$(add_session "$TOPIC_ID" place-topic) || fail "could not add a Session to $TOPIC"
OTHER_ID=$(topic_new "$OTHER") || fail "could not make $OTHER"
add_session "$OTHER_ID" other-topic >/dev/null || fail "could not add a Session to $OTHER"
muxify topic pin --topic "$OTHER_ID" --json >/dev/null || fail "could not pin $OTHER"
muxify topic pin --topic "$TOPIC_ID" --json >/dev/null || fail "could not pin $TOPIC"
on_host "tmux new-window -d -t '$TOPIC_SESSION:' -n second" || fail "could not add a Window to $TOPIC_SESSION"
on_host "tmux select-window -t '$TOPIC_SESSION:0'"
tabs "$URL"

agent-device close >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null 2>&1 || fail "no Dev Host on Home"

echo "1/7  a Tab of the Topic's Window opens in the Web View"
open_topic "$TOPIC"
open_title_sheet header-title
press_tab_row "the Title Sheet does not list the Tab"
page_on_top "the Web View did not show the page"
agent-device is text 'id="topic-title"' "$TOPIC" >/dev/null 2>&1 || fail "the Web View's title is not the Topic's"
echo "     the page, under the Topic's title"

echo "2/7  the Web View's title reaches the Topics list"
open_title_sheet web-view-title
agent-device press 'label="Topics"' >/dev/null 2>&1
agent-device wait "label=\"Topic $OTHER\"" 15000 >/dev/null 2>&1 || fail "the Web View's Title Sheet does not list the Topics"
# A press on a list that still changes lands nowhere.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press "role=button label=\"Topic $OTHER\"" >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "the Topic pick did not go to the Terminal Screen"
agent-device is text 'id="topic-title"' "$OTHER" >/dev/null 2>&1 || fail "the Topic pick did not open $OTHER"
agent-device is exists "role=text text=\"$MARKER\"" >/dev/null 2>&1 && fail "the Web View is still on top after the Topic pick"
echo "     $OTHER on the Terminal Screen"

echo "3/7  $TOPIC opened again has its page on top, in the Window the phone was in"
on_host "tmux select-window -t '$TOPIC_SESSION:1'"
back_to_home
open_topic "$TOPIC"
page_on_top "the reopened Topic did not show its page"
wait_until 10 "Window 0 of the Place" in_window 0 \
  || fail "the reopened Topic is in Window $(window_now), not in Window 0 where the phone left it"
echo "     the page, and Window 0 under it"

echo "4/7  after a relaunch, $TOPIC opens on its page with no Terminal Screen first, and does not resize the Window"
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
slow_link
RELAYED_BEFORE=$(relayed)
mac_sized
on_host "tmux select-window -t '$TOPIC_SESSION:1'"
[ "$(clients)" = 0 ] || fail "the Topic's Session still has a Client after the app was stopped"
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null 2>&1
agent-device wait 'label="Home view"' 15000 >/dev/null 2>&1 || fail "Home is not on top"
agent-device wait "label=\"Topic $TOPIC\"" 15000 >/dev/null 2>&1 || fail "Home does not list $TOPIC"
agent-device press "role=button label=\"Topic $TOPIC\"" >/dev/null 2>&1
fresh_page "the Topic opened after a relaunch did not show its page"
echo "     the page, one Client, Window 0, and Window 0 still $MAC_SIZE"

echo "5/7  Home stays open until a tap on $TOPIC restores its page"
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
python3 - "$DATA/muxify-settings.json" "$DATA/muxify-records.json" "$TOPIC_ID" <<'PY'
import json, sys
settings_path, records_path, topic = sys.argv[1:]
settings = json.load(open(settings_path))
settings["reconnectOnStart"] = True
json.dump(settings, open(settings_path, "w"))
last = json.load(open(records_path)).get("lastPlace") or {}
assert last.get("topicId") == topic, f"the Last Place is {last}"
PY
[ $? = 0 ] || fail "the Last Place is not $TOPIC"
slow_link
hold_link
RELAYED_BEFORE=$(relayed)
mac_sized
on_host "tmux select-window -t '$TOPIC_SESSION:1'"
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null || fail "a slow Host kept Home covered"
agent-device wait absent 'id="connection-screen"' 5000 >/dev/null || fail "the M covered Home"
release_link
agent-device wait 'id="hosts-title" label="Hosts"' 15000 >/dev/null || fail "the Host did not recover"
agent-device wait stable 500 8000 >/dev/null || fail "Home did not settle"
agent-device is visible 'role=segmented-control label="Home view"' >/dev/null || fail "the late answer took Home away"
agent-device press "role=button label=\"Topic $TOPIC\"" >/dev/null || fail "the saved Topic did not open"
fresh_page "a tap after the cold start did not show the page of $TOPIC"
echo "     the page, one Client, Window 0, and Window 0 still $MAC_SIZE"

echo "6/7  a Window picked from the page goes to the terminal, which sizes the Window, and the Topic forgets the page"
open_title_sheet web-view-title
agent-device press 'label="Windows"' >/dev/null 2>&1
agent-device wait 'label="second"' 15000 >/dev/null 2>&1 || fail "the Web View's Title Sheet does not list the Windows"
# A press on a list that still changes lands nowhere.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="second"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "the Window pick did not go to the Terminal Screen"
agent-device is exists "role=text text=\"$MARKER\"" >/dev/null 2>&1 && fail "the Web View is still on top after the Window pick"
wait_until 10 "the terminal to size Window 1" phone_sized 1 \
  || fail "Window 1 is still $MAC_SIZE with the Terminal Screen shown"
back_to_home
open_topic "$TOPIC"
# The Window is already the picked one, so only time shows that no restore moves it.
# absence: the forgotten page over the terminal, and a move off Window 1
sleep 3
agent-device is exists "role=text text=\"$MARKER\"" >/dev/null 2>&1 && fail "the Topic opened its page again after a Window pick"
in_window 1 || fail "the reopened Topic is in Window $(window_now), not in Window 1 that was picked"
echo "     the terminal in Window 1, and no page"

echo "7/7  a Tab closed on the Mac stays on screen until Back"
open_title_sheet header-title
press_tab_row "the Title Sheet does not list the Tab again"
page_on_top "the Web View did not show the page again"
tabs ""
agent-device wait 'label="Closed · Open again"' 20000 >/dev/null || fail "the Tab did not report the close"
agent-device is visible "role=text text=\"$MARKER\"" >/dev/null || fail "closing the Tab removed the page"
back_to_home
open_topic "$TOPIC"
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "the Topic did not open on its Pane"
agent-device is exists "role=text text=\"$MARKER\"" >/dev/null 2>&1 && fail "the Topic opened the page of a closed Tab"
echo "     the page until Back and the Pane in the Topic opened again"

agent-device close >/dev/null 2>&1
echo
echo "PASS: a Topic opened again is where it was left, its page included, also"
echo "      with no Attach up: after a relaunch and on a cold start, the page shows with no Terminal"
echo "      Screen first and does not resize the Mac's Window; a Window picked from"
echo "      the page goes to the terminal and forgets the page; and a Tab the"
echo "      Host lists no more keeps its page until Back."
