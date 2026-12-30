#!/bin/bash
# e2e: seam:webkit
# e2e proves: `src/browser/tab-sync.ts` `src/components/page-status-title.tsx` `src/browser/live-pages.ts` `src/browser/live-pages-context.tsx` `src/app/web-view.tsx` `src/hooks/use-open-pages.ts`
#
# Live Pages: a page left and opened again is as the user left it, a form half
# filled in included.
#
# What this proves, against one Topic in the sandbox:
#
#   1  a Tab opened in the Topic loads its page, and text goes into its form
#   2  Back to Home, then the Topic again: the page is on top with
#      the text still in the form, and the page did not load again
#
#   3  the Mac closes a visible Tab and the phone opens it again
#   4  a failed link leaves the form intact. Try again opens the failed address.
#
# Jest proves the rest, with the WebView as a host element
# (src/browser/live-pages-context.test.tsx): each Topic has its own page of a
# Tab, and a Topic that the Listing no longer has releases its page. A Window
# pick keeps the page (src/browser/live-pages.test.ts, e2e/topic-place.sh), and
# Close Page releases it (e2e/phone-tabs.sh).
#
# A page that loads again gets a new load id from its script, so the same id
# means the same page. The form's text shows in a line under it, which the
# script writes, so a form that a reload or the back-forward cache filled in
# again would not show it.
#
# The Tabs are stored in the sandbox's tmux Window options (`stored-tabs`, see
# e2e/sandbox.sh), and the page is served at this Mac's Tailscale address, as in
# e2e/topic-place.sh. No step talks to the Muxify app on this Mac.
#
# Requires a configured .env.local, a booted simulator and Tailscale up on this Mac.
# Usage:  bash e2e/live-pages.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ROOT=$MUXIFY_E2E_ROOT
MARKER=live-pages-e2e-marker
TOPIC_A="e2e Live Topic"

on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

TAB_TITLE="E2E Live page"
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

SERVER=
trap '[ -n "$SERVER" ] && kill $SERVER 2>/dev/null' EXIT

topic_new() {
  muxify topic new "$1" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])'
}

add_session() {
  mkdir -p "$ROOT/$2"
  muxify topic add-session "$ROOT/$2" --topic "$1" --json \
    | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["session_name"])'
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

open_topic() {
  agent-device wait 'label="Home view"' 15000 >/dev/null 2>&1 || fail "Home is not on top"
  agent-device wait "label=\"Topic $1\"" 15000 >/dev/null 2>&1 || fail "Home does not list $1"
  agent-device press "role=button label=\"Topic $1\"" >/dev/null 2>&1
  agent-device wait 'id="topic-title"' 20000 >/dev/null 2>&1 || fail "$1 did not attach"
}

# The Tab, from the Title Sheet of the Terminal Screen.
open_tab() {
  open_title_sheet header-title
  agent-device press 'label="Windows"' >/dev/null 2>&1
  press_tab_row "the Title Sheet does not list the Tab"
  page_on_top "the Web View did not show the page"
}

page_on_top() {
  agent-device wait "text=\"$MARKER\"" 20000 >/dev/null 2>&1 || fail "$1"
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 || fail "the Web View has no Header title"
}

# The load id the page's script wrote, of the page on screen.
load_id() {
  agent-device snapshot 2>/dev/null | grep -oE 'load-[a-z0-9]{8}' | head -1
}

type_draft() {
  agent-device fill 'label="Draft field"' "$1" >/dev/null 2>&1 || fail "could not type into the page's form"
  agent-device wait "text=\"typed: $1\"" 8000 >/dev/null 2>&1 || fail "the page did not take the text $1"
}

has_draft() {
  agent-device wait "text=\"typed: $1\"" 8000 >/dev/null 2>&1 || fail "$2"
}

echo "0/4  a Topic, and a page with a form at this Mac's Tailscale address"
ADDRESS=$(tailscale ip -4 2>/dev/null | head -1)
[ -n "$ADDRESS" ] || fail "this Mac has no Tailscale address: start Tailscale"
PORT=$(python3 -c 'import socket, sys; s = socket.socket(); s.bind((sys.argv[1], 0)); print(s.getsockname()[1])' "$ADDRESS")
URL="http://$ADDRESS:$PORT/"
mkdir -p "$ROOT/www"
cat >"$ROOT/www/index.html" <<HTML
<!doctype html><title>E2E Live page</title>
<meta name="viewport" content="width=device-width">
<h1>$MARKER</h1>
<p><a href="/settings">Open settings</a></p>
<p id="load"></p>
<input id="draft" aria-label="Draft field" autocomplete="off">
<p id="typed"></p>
<script>
  document.getElementById('load').textContent = 'load-' + Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  document.getElementById('draft').addEventListener('input', (event) => {
    document.getElementById('typed').textContent = 'typed: ' + event.target.value;
  });
</script>
HTML
python3 "$(dirname "$0")/live-pages/serve.py" "$ADDRESS" "$PORT" "$ROOT/www" >/dev/null 2>&1 &
SERVER=$!
wait_until 5 "the page at the Tailscale address" curl -s -o /dev/null "$URL" \
  || fail "the page is not up at the Tailscale address"

DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)
python3 - "$DATA/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
records = json.load(open(path.replace("muxify-settings.json", "muxify-records.json")))
settings["chooserListPreferences"] = {host["id"]: ["windows", "topics"] for host in records["hosts"]}
json.dump(settings, open(path, "w"))
PY
A_ID=$(topic_new "$TOPIC_A") || fail "could not make $TOPIC_A"
add_session "$A_ID" live-a >/dev/null || fail "could not add a Session to $TOPIC_A"
muxify topic pin --topic "$A_ID" --json >/dev/null || fail "could not pin $TOPIC_A"
for window in $(on_host "tmux list-windows -a -F '#{window_id}'"); do
  stored-tabs "$window" 0 "$URL" || fail "could not store the Tabs of $window"
done

agent-device close >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null 2>&1 || fail "no Dev Host on Home"

echo "1/4  a Tab in $TOPIC_A loads its page, and text goes into its form"
open_topic "$TOPIC_A"
open_tab
LOAD_A=$(load_id)
[ -n "$LOAD_A" ] || fail "the page has no load id"
type_draft draft-a
echo "     $LOAD_A, with draft-a in the form"

echo "2/4  Back, then $TOPIC_A again: the same page, the text still there"
back_to_home
open_topic "$TOPIC_A"
page_on_top "$TOPIC_A opened again did not have its page on top"
has_draft draft-a "the form lost its text after Back and the Topic opened again"
[ "$(load_id)" = "$LOAD_A" ] || fail "the page loaded again after Back: $(load_id), not $LOAD_A"
echo "     $LOAD_A, draft-a"

evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/live-pages.failure}
shots=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
echo "3/4  The Mac closes the visible Tab, then the phone opens it again"
pictures="$shots/closed"
mkdir -p "$pictures" || fail "cannot save evidence"
picture() {
  xcrun simctl io "$MUXIFY_E2E_DEVICE" screenshot "$pictures/$1.png" &
  local shot=$!
  agent-device snapshot --json >"$pictures/$1.json" || fail "cannot read $1"
  wait "$shot" || fail "cannot capture $1"
}
picture before-close
for window in $(tmux list-windows -a -F '#{window_id}'); do
  stored-tabs "$window" || fail "cannot close the Tab of $window"
done
agent-device wait 'label="Closed · Open again"' 20000 >/dev/null || fail "no Open again"
picture closed
has_draft draft-a "closing the Tab removed the form"
if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ]; then
  link_fault on connection.slow '{"host":"e2e-dev","waitMs":3000}' || exit 1
fi
agent-device press 'label="Closed · Open again"' >/dev/null || fail "could not tap Open again"
agent-device wait 'label="Opening…"' 3000 >/dev/null || fail "no Opening status"
picture opening
agent-device wait absent 'label="Opening…"' 20000 >/dev/null || fail "the Tab is still opening"
if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ]; then
  link_fault off connection.slow || exit 1
fi
agent-device wait absent 'id="page-status"' 5000 >/dev/null || fail "the Tab did not reopen"
agent-device wait 'id="web-view-title"' 20000 >/dev/null || fail "the Tab did not return"
picture reopened
has_draft draft-a "opening again lost the draft"
[ "$(load_id)" = "$LOAD_A" ] || fail "opening again loaded a new page"
tmux list-windows -a -F '#{@muxify_tabs}' | grep -qF "$URL" || fail "the Host has no reopened Tab"
cat "$(dirname "$0")/lib/Screen.swift" "$(dirname "$0")/live-pages/closed.swift" | swift - "$pictures" || fail "the page moved or the status had the wrong colour"

echo "4/4  a failed link keeps the form and Try again requests /settings"
mkdir -p "$shots" || fail "cannot make the evidence directory"
capture() {
  agent-device wait stable 500 10000 >/dev/null || fail "the page did not settle"
  agent-device snapshot --json >"$shots/$1.json" || fail "no snapshot"
  xcrun simctl io "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}" screenshot "$shots/$1.png" || fail "no picture"
}
capture before
simulated=no
if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ] && declare -F link_fault >/dev/null; then
  simulated=yes
  # The server would hold the request. Only the tunnel failure can produce the retry action.
  touch "$ROOT/www/retry" || fail "cannot set up the retry"
  link_fault on web.cannot-connect || exit 1
fi
agent-device press 'label="Open settings"' >/dev/null || fail "no settings link"
agent-device wait 'label="Not opened · Try again"' 30000 >/dev/null || fail "no retry action"
has_draft draft-a "the failed link lost the form"
[ "$(load_id)" = "$LOAD_A" ] || fail "the failed link replaced the page"
capture failed
if [ "$simulated" = yes ]; then
  link_fault off web.cannot-connect || exit 1
else
  touch "$ROOT/www/retry" || fail "cannot set up the retry"
fi
agent-device press 'label="Not opened · Try again"' >/dev/null || fail "cannot retry"
agent-device wait 'label="Opening /settings…"' 10000 >/dev/null || fail "no retry status"
has_draft draft-a "the retry lost the form"
agent-device wait 'label="Loading page"' 10000 >/dev/null || fail "slow link has no progress line"
capture opening
touch "$ROOT/www/ready"
agent-device wait 'text="Saved settings page"' 20000 >/dev/null || fail "the retry did not open /settings"
agent-device wait absent 'label="Opening /settings…"' 10000 >/dev/null || fail "the retry status stayed"
cat "$(dirname "$0")/lib/Screen.swift" "$(dirname "$0")/live-pages/appearance.swift" | swift - "$shots" || fail "the page shifted or used the wrong colour"

agent-device close >/dev/null 2>&1
echo
echo "PASS: a page left by Back comes back as it was, form text and all,"
echo "      with no reload."
