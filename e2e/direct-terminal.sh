#!/bin/bash
# e2e: seam:url-scheme
# e2e proves: `app.json` `src/app/_layout.tsx` `src/app/select.tsx` `src/app/return-to.tsx` `src/components/session-search.tsx` `src/navigation/link-stack.ts` `src/navigation/reset-stack.ts` `src/navigation/use-back-name.ts`
[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -euo pipefail
. "$(dirname "$0")/wait.sh"
: "${MUXIFY_E2E_DEVICE:?Set MUXIFY_E2E_DEVICE to a simulator UDID}"
ad() { agent-device "$@" --session muxify-direct-entry; }
trap 'ad close >/dev/null 2>&1 || true' EXIT
records="$(xcrun simctl get_app_container "$MUXIFY_E2E_DEVICE" dev.muxify.app data)/Documents/muxify-records.json"
url=$(python3 - "$records" <<'PY'
import json,sys,urllib.parse
host=next(h for h in json.load(open(sys.argv[1]))['hosts'] if h['displayName']=='Dev Host')
print('muxify://terminal?'+urllib.parse.urlencode({'hostId':host['id'],'session':'0'}))
PY
)
ad open dev.muxify.app --platform ios --udid "$MUXIFY_E2E_DEVICE" --relaunch
xcrun simctl terminate "$MUXIFY_E2E_DEVICE" dev.muxify.app
xcrun simctl openurl "$MUXIFY_E2E_DEVICE" "$url"
ad open dev.muxify.app --platform ios --udid "$MUXIFY_E2E_DEVICE"
# iOS asks before it opens the link, in an alert that a slow snapshot can show
# late. An alert left up blocks the suites after this one, so it is answered
# whenever it shows, until the Terminal Screen is up.
terminal_up() {
  ad is exists 'id="pane-command"' >/dev/null 2>&1 && return 0
  ! ad is exists 'role=button label="Open"' >/dev/null 2>&1 || ad press 'role=button label="Open"' --settle >/dev/null 2>&1
  return 1
}
wait_until 30 "the Terminal Screen after the link" terminal_up
# Back to Home is proved by
# src/navigation/direct-terminal-journey.test.tsx.
echo 'Cold direct entry opens the Terminal Screen past the iOS alert.'

# A link in a page of the Web View opens another Session. Back says the page's
# name and shows the page again, loaded once, over the first Session's Attach.
tmux new-session -d -s other -c "$MUXIFY_E2E_ROOT"
site=$MUXIFY_E2E_ROOT/site
mkdir -p "$site"
echo '<title>Board</title><meta name="viewport" content="width=device-width"><p><a href="muxify://select?host=Dev%20Host&session=other">Open the agent</a></p><p id="n"></p><script>n.textContent="Loaded at "+Date.now()</script>' > "$site/index.html"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$site" >/dev/null 2>&1 &
server=$!
trap 'kill $server 2>/dev/null; ad close >/dev/null 2>&1 || true' EXIT
window=$(tmux display -p -t 0 '#{window_id}')
loaded() { ad snapshot --json 2>/dev/null | grep -o 'Loaded at [0-9]*' | head -1; }
on_page() { [ -n "$(loaded)" ]; }
attached() { ad snapshot --json 2>/dev/null | python3 -c "
import json,sys
sys.exit(not any(n.get('identifier')=='attached-session' and n.get('label')=='$1' for n in json.load(sys.stdin)['data']['nodes']))"; }
xcrun simctl openurl "$MUXIFY_E2E_DEVICE" "muxify://web-view?url=http%3A%2F%2F127.0.0.1%3A$port%2F&window=${window/@/%40}"
wait_until 30 "the page in the Web View" on_page
first=$(loaded)
ad press 'label="Open the agent"' --settle >/dev/null
wait_until 30 "the Session of the link" attached other
ad press 'role=button label="Board"' --settle >/dev/null
wait_until 30 "the page after Back" on_page
[ "$(loaded)" = "$first" ] || { echo "FAIL: the page loaded again: $first, then $(loaded)"; exit 1; }
wait_until 10 "the first Session's Client" sh -c "tmux list-clients -F '#{session_name}' | grep -qx 0"
echo 'Back from a link in a page shows that page again, over its own Session.'
