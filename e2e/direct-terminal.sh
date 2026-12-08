#!/bin/bash
# e2e: seam:url-scheme
# e2e proves: `app.json` `src/app/_layout.tsx`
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
# Back to the Host Screen and then Home is proved by
# src/navigation/direct-terminal-journey.test.tsx.
echo 'Cold direct entry opens the Terminal Screen past the iOS alert.'
