#!/bin/bash
# e2e: seam:web-proxy
# e2e proves: `src/browser/web-proxy.ts` `src/browser/host-routes.ts` `src/browser/link-rule.ts` `modules/web-proxy/*`
#
# A link at a Host-only address, such as `http://localhost:5173/`, loads from the
# Host: the Web View's request goes through the app's SOCKS proxy and down an
# SSH channel, so the Host's sshd dials the address, and the URL stays as it is
# (ADR 0062).
#
# What this proves, against the sandbox's Session 0:
#
#   1  a Pane prints `http://localhost:<port>/` and the page is served by a
#      server at the Host's loopback. A tap opens the Phone Tab and the page's
#      text shows, with its address unchanged
#   2  the app's Log says that the proxy sent that request through the Host's
#      tunnel. The simulator shares this Mac's network, so a page that loaded
#      directly would show the same text: the Log line is the proof that it
#      did not
#
# The page text is in the accessibility tree. The Log is the app's own, in its
# container, where `e2e/run.sh` copies it from for a failure.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/host-only-link.sh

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

pane() { on_host "tmux capture-pane -p -t '$PANE'" | grep -v '^[[:space:]]*$'; }
shown() { local now; now=$(pane); [ -n "$now" ] && ! grep -q 'clear; ' <<<"$now"; }

# One fact about the screen from the accessibility tree.
tree() { agent-device snapshot --json 2>/dev/null | python3 -c "$1"; }

# The Surface area's frame, as `x y width height`.
surface_frame() {
  tree "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n.get('identifier') == 'surface-area':
        r = n['rect']; print(r['x'], r['y'], r['width'], r['height']); break
"
}

# The app's Log of this launch, which the app writes into its container.
app_log() {
  local folder
  folder="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-logs"
  cat "$folder"/* 2>/dev/null
}
logged() { app_log | grep -E "$1"; }

echo "0/2  a page at the Host's loopback, and a Pane with its link"
PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
mkdir -p "$ROOT/www"
cat >"$ROOT/www/index.html" <<'HTML'
<!doctype html><title>E2E host-only</title>
<meta name="viewport" content="width=device-width">
<h1>host-only-marker</h1>
HTML
python3 -u -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT/www" >"$ROOT/www.log" 2>&1 &
SERVER=$!
wait_until 5 "the page server answers" curl -s -o /dev/null "http://127.0.0.1:$PORT/index.html" || fail "the page server never answered"
: >"$ROOT/www.log"
URL="http://localhost:$PORT/index.html"
attach
read -r X0 Y0 WIDTH HEIGHT <<<"$(surface_frame)"
[ -n "${HEIGHT:-}" ] || fail "no Surface area on screen"
read -r COLS ROWS <<<"$(on_host "tmux display-message -p -t '$PANE' '#{pane_width} #{pane_height}'")"
on_host "tmux send-keys -t '$PANE' C-c; tmux send-keys -t '$PANE' C-u; tmux send-keys -t '$PANE' \"clear; echo $URL\" Enter"
wait_until 5 "the Pane shows the URL" shown || fail "the Pane never ran the echo"
echo "     serving $URL"

echo "1/2  a tap on the link shows the page, with the address as it is"
# A cell in the first row, over the URL: its middle is 10 cells in.
TAP=$(python3 -c "
import sys
x0, y0, w, h, cols, rows = map(float, sys.argv[1:])
print(round(x0 + 10.5 * w / cols), round(y0 + 0.5 * h / rows))
" "$X0" "$Y0" "$WIDTH" "$HEIGHT" "$COLS" "$ROWS")
# shellcheck disable=SC2086
agent-device press $TAP >/dev/null 2>&1
agent-device wait 'text="host-only-marker"' 20000 >/dev/null 2>&1 || fail "the page of $URL never showed"
agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 || fail "the Web View has no Header title"
echo "     the page showed"

echo "2/2  the Log says that the request went through the Host"
wait_until 10 "the proxy's line for localhost:$PORT" logged "\"web-proxy\",\"text\":\"localhost:$PORT: through the Host, tunnel on 127\\.0\\.0\\.1:[0-9]+" \
  || fail "the Log has no tunnel line for localhost:$PORT: $(app_log | grep web-proxy | tail -5)"
logged "\"web-proxy\",\"text\":\"localhost:$PORT: direct" && fail "the request went direct"
logged "\"web-proxy\",\"text\":\"localhost:$PORT: refused" && fail "the request was refused"
grep -q "GET /index.html " "$ROOT/www.log" || fail "the server saw no request: $(cat "$ROOT/www.log")"
echo "     $(app_log | grep -E "\"web-proxy\",\"text\":\"localhost:$PORT" | head -1)"

echo
echo "PASS: a Host-only link loads from the Host, through the Host's tunnel, with its address as it was."
