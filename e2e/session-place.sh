#!/bin/bash
# e2e: journey:place
# e2e proves: `src/browser/place-tab-route.ts` `src/hooks/use-route-session.ts` `src/domain/window-pages.ts` `src/topics/visit.ts`
#
# The Session Place: a Session with no Topic, opened again on the phone with
# no Attach up, is where it was left, a Browser Tab included, as a Topic is
# (e2e/topic-place.sh). This is the one device check that the owner of a page
# first relaunch is a Session. Jest proves the rest of the Session Place
# (src/tmux/attach.test.ts, src/hooks/use-host-entry.test.tsx), and
# e2e/topic-place.sh runs the Window pick, the Tab pick, the cold start and the
# Tab that the Host lists no more, with a Topic as the owner.
#
# What this proves, against a Session with no Topic in the sandbox:
#
#   1  a Tab picked in the Title Sheet of a Session opened from the Sessions
#      tab takes the Terminal Screen's place, and the Session Place saves the
#      Window and the Tab
#   2  after a relaunch, the Session opened from the Sessions tab, with no
#      Attach up, has its page on top with no Terminal Screen first: one
#      Client attaches, it is in the Place's Window, and the tmux Window keeps
#      its size, because no Surface has said one
#
# Step 2 runs over a slow link (e2e/slow-launch.sh), so that a Terminal
# Screen mounted under the page would have its grid before the Attach is up,
# and it reads the app's own log: no Terminal Screen opened, and no size went
# to tmux, while only the page was shown.
#
# The Tabs are stored in the sandbox's tmux Window options as desktop Muxify
# stores them (`stored-tabs`, see e2e/sandbox.sh), and the app gets them from
# the sandbox's real `muxify server`: no step talks to the Muxify app on this
# Mac. A stored Tab has no title yet, so its row is its address. The page is
# served at this Mac's Tailscale address, as in e2e/browser-tabs.sh.
#
# Requires a configured .env.local, a booted simulator and Tailscale up on this Mac.
# Usage:  bash e2e/session-place.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ROOT=$MUXIFY_E2E_ROOT
MARKER=session-place-e2e-marker
PAGE_TITLE="E2E Session Place page"
SESSION=e2e-place
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents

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

# The Tabs stored for every Window on the Host: the page and a public site.
tabs() {
  for window in $(on_host "tmux list-windows -a -F '#{window_id}'"); do
    stored-tabs "$window" 0 "$1" https://example.com/ || fail "could not store the Tabs of $window"
  done
}

window_now() { on_host "tmux display-message -p -t '$SESSION' '#{window_index}'"; }
in_window() { [ "$(window_now)" = "$1" ]; }
# A size that no phone has, for Window 1, which a Client with no size leaves as
# it is. resize-window sets window-size to manual, so that is unset again.
MAC_SIZE=123x41
mac_sized() {
  on_host "tmux resize-window -t '$SESSION:1' -x 123 -y 41 && tmux set-option -w -t '$SESSION:1' -u window-size" \
    || fail "could not size Window 1"
  [ "$(window_size)" = "$MAC_SIZE" ] || fail "Window 1 is $(window_size), not $MAC_SIZE"
}
window_size() { on_host "tmux display-message -p -t '$SESSION:1' '#{window_width}x#{window_height}'"; }
phone_sized() { [ "$(window_size)" != "$MAC_SIZE" ]; }
# The phone's Clients on the Session. A Listener, such as the Host Server's,
# asks for ignore-size and is no one's Client, as tmux-client.ts counts them.
clients() { on_host "tmux list-clients -t '$SESSION' -F '#{client_flags}'" | grep -vc ignore-size; }
one_client() { [ "$(clients)" = 1 ]; }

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

# The page is on top of a fresh Attach of $SESSION, and no Terminal Screen has
# been under it: one Client, Window 1, and Window 1 at the size it had.
fresh_page() {
  page_on_top "$1"
  agent-device is exists 'id="pane-command"' >/dev/null 2>&1 && fail "a Terminal Screen is on screen under the page"
  wait_until 10 "one Client on $SESSION" one_client \
    || fail "$SESSION has $(clients) Clients, not 1, with the page on top"
  # The Attach restores the Place after it attaches.
  wait_until 10 "Window 1 of the Place" in_window 1 \
    || fail "the Session is in Window $(window_now), not in Window 1 of its Place"
  # absence: no Terminal Screen under the page sizes the Window once the Attach is up
  sleep 3
  page_first "the app's log says the phone showed a Terminal Screen or sized the Window with only the page on top"
  [ "$(window_size)" = "$MAC_SIZE" ] || fail "Window 1 is $(window_size): the phone sized it with only the page on top"
  [ "$(relayed)" -gt "$RELAYED_BEFORE" ] || fail "no Connection went through the slow relay"
}

# Opens a Session from a row of the Sessions tab and waits for it to attach.
open_session() {
  agent-device wait 'label="Host Options"' 15000 >/dev/null 2>&1 || fail "the Host Screen is not on top"
  agent-device wait "label=\"Session $1\"" 15000 >/dev/null 2>&1 || fail "the Sessions tab does not list $1"
  agent-device press "label=\"Session $1\"" >/dev/null 2>&1
}

terminal_on() {
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "$2"
  agent-device is text 'id="attached-session"' "$1" >/dev/null 2>&1 || fail "the Terminal Screen is not on $1"
  agent-device is exists "text=\"$MARKER\"" >/dev/null 2>&1 && fail "the Web View is still on top: $2"
  return 0
}

page_on_top() {
  agent-device wait "text=\"$MARKER\"" 20000 >/dev/null 2>&1 || fail "$1"
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 || fail "the Web View has no Header title"
}

# The Session Place the app saved for $SESSION, as "<window index> <tab url or none>".
saved_place() {
  python3 - "$DATA/muxify-records.json" "$SESSION" <<'PY'
import json, sys
records = json.load(open(sys.argv[1]))
assert "topicPlaces" not in records, "the records still have topicPlaces"
for place in records.get("places", []):
    if place["owner"] == {"kind": "session", "session": sys.argv[2]}:
        print(place["window"]["index"], (place["tab"] or {}).get("url", "none"))
PY
}
place_is() { [ "$(saved_place)" = "$1" ]; }

echo "0/2  a Session with no Topic and two Windows, and a page at this Mac's Tailscale address"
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

python3 - "$DATA/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
records = json.load(open(path.replace("muxify-settings.json", "muxify-records.json")))
settings["chooserListPreferences"] = {host["id"]: ["windows", "sessions"] for host in records["hosts"]}
json.dump(settings, open(path, "w"))
PY
on_host "tmux new-session -d -s '$SESSION' -n first -c '$ROOT'" || fail "could not make $SESSION"
on_host "tmux new-window -d -t '$SESSION:' -n second" || fail "could not add a Window to $SESSION"
# The Session opens in Window 1, so its Place is Window 1.
on_host "tmux select-window -t '$SESSION:1'" || fail "could not select Window 1 of $SESSION"
tabs "$URL"

agent-device close >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
agent-device press 'label="Host Dev Host"' --settle >/dev/null 2>&1

echo "1/2  a Tab takes the Terminal Screen's place, and the Session Place saves it"
open_session "$SESSION"
terminal_on "$SESSION" "$SESSION did not attach"
open_title_sheet header-title
press_tab_row "the Title Sheet does not list the Tab"
page_on_top "the Web View did not show the page"
wait_until 10 "the Session Place with the page" place_is "1 $URL" \
  || fail "the Session Place of $SESSION is \"$(saved_place)\", not Window 1 with the page"
echo "     the page on top, and the Place is Window 1 with the page"

echo "2/2  after a relaunch, $SESSION opens on its page with no Terminal Screen first, and does not resize the Window"
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
slow_link
RELAYED_BEFORE=$(relayed)
mac_sized
on_host "tmux select-window -t '$SESSION:0'"
[ "$(clients)" = 0 ] || fail "$SESSION still has a Client after the app was stopped"
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
agent-device press 'label="Host Dev Host"' --settle >/dev/null 2>&1
open_session "$SESSION"
fresh_page "the Session opened after a relaunch did not show its page"
echo "     the page, one Client, Window 1, and Window 1 still $MAC_SIZE"

agent-device close >/dev/null 2>&1
echo
echo "PASS: a Tab picked in a Session with no Topic is saved in its Session Place;"
echo "      with no Attach up, after a relaunch, the Session opens on its page with"
echo "      no Terminal Screen first and does not resize the Mac's Window."
