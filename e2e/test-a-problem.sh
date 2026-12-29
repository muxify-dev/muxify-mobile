#!/bin/bash
# e2e: journey:test-a-problem
# e2e proves: `src/app/link-faults.tsx` `src/app/settings.tsx` `src/components/reset-problems.tsx` `src/components/home-hosts-menu.tsx` `src/diagnostics/saved-problems.ts` `src/ssh/link-faults/menu.ts` `src/ssh/link-faults/problem-menu.ts`
[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -euo pipefail
ad() { agent-device "$@" --udid "$SIMULATOR_UDID"; }
launch() {
  ad open dev.muxify.app --platform ios --relaunch >/dev/null
  ad wait 'label="Home view"' 35000 >/dev/null
}
tap() {
  local target="role=button label=\"$1\""
  ad wait "$target" 18000 >/dev/null
  ad press "$target" --settle >/dev/null
}
problem() {
  tap Settings
  tap "Test a problem"
  tap "$1"
  tap "$2"
}

launch
problem "Chat View" "New messages stop"
tap Start
ad wait 'label="Stop"' 8000 >/dev/null
launch
tap "1 problem on · Stop"
ad wait absent 'label="1 problem on · Stop"' 8000 >/dev/null
ad wait 'id="hosts-title" label="Hosts"' 10000 >/dev/null
echo "ok: the menu Test survived a restart and Stop cleared the line"

problem "Whole connection" "The connection drops"
# The SwiftUI picker opens at the value, on the right of the row.
ad wait 'label="Down for, 10 s"' 8000 >/dev/null
xy=$(ad snapshot --json | python3 -I -c '
import json, sys
row = next(node["rect"] for node in json.load(sys.stdin)["data"]["nodes"] if node.get("label") == "Down for, 10 s")
print(round(row["x"] + row["width"] - 28), round(row["y"] + row["height"] / 2))')
# shellcheck disable=SC2086
ad press $xy --settle >/dev/null
tap "Until the test ends"
ad wait 'label="Down for, Until the test ends"' 8000 >/dev/null
tap Start
ad wait 'label="Stop"' 8000 >/dev/null
launch
ad wait 'label="Dev Host is slow"' 18000 >/dev/null
ad is absent 'label="1 problem on · Stop"' >/dev/null
ad wait 'label="Dev Host not answering"' 16000 >/dev/null
echo "ok: the saved Test affected the first Connection and the Host status took priority"
tap Settings
tap "Reset all problems"
launch
ad wait 'label="Session 0"' 25000 >/dev/null
ad wait 'id="hosts-title" label="Hosts"' 10000 >/dev/null
problem "Whole connection" "The connection drops"
ad wait 'label="Down for, 10 s"' 8000 >/dev/null
ad wait 'label="Start"' 8000 >/dev/null
echo "PASS: Reset all problems restored the Connection and default settings"
