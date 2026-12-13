#!/bin/bash
# e2e: seam:logs
# e2e proves: `src/app/logs.tsx` `src/hooks/use-copy-log.ts` `src/components/log-menu.tsx` `src/diagnostics/*` `src/ssh/connect-summary.ts` `src/ssh/connect-host.ts` `modules/diagnostics/*`
#
# Opens the dev Host's Host Screen, so the app connects and its Host Server
# pushes the first Listing, then relaunches the app and copies the previous
# launch's Log from Settings › Logs. The Log of a launch stays after the app
# stops and starts again, and the copy has the launch's head. The connect is
# told the way a slow connect is read:
#
# - one summary line, `connect <s> s: ssh …, host-server start …, topics …`;
# - a connection id on every line of the Connection, the Host Server's
#   request lines and its stderr included, so the two sides read together.
#
# All logs then says that iOS has sent no crash report yet.
#
#   bash e2e/connect-log.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -euo pipefail

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")

bash "$(dirname "$0")/topics-tab.sh"
muxify topic new "e2e Connect Log" --json >/dev/null

agent-device open "$APP" --platform ios --relaunch "${device[@]}"
agent-device wait 'label="Host Dev Host"' 15000
agent-device press 'label="Host Dev Host"'
# The card shows once the first Listing came: the summary line is written then.
agent-device wait 'label="Topic e2e Connect Log"' 30000
agent-device close

# The launch that connected is the previous one now.
agent-device open "$APP" --platform ios --relaunch "${device[@]}"
agent-device wait 'role=button label="Settings"' 15000
agent-device press 'role=button label="Settings"'
agent-device wait 'label="Logs"' 8000
agent-device press 'label="Logs"'
agent-device wait 'label="Previous launch"' 8000
agent-device press 'label="Previous launch"' --settle
agent-device press 'label="Copy log"'
agent-device wait 'label="Log copied"' 8000
xcrun simctl pbpaste "${MUXIFY_E2E_DEVICE:-booted}" > "$MUXIFY_E2E_ROOT/connect-log.txt"
# The Note floats over the top rows (ADR 0071), All logs too, until it goes.
agent-device wait absent 'label="Log copied"' 10000
agent-device press 'role=button label="All logs"' --settle
agent-device scroll down --until 'label="iOS crash reports"' --max-passes 5 --settle
agent-device wait 'label="iOS crash reports"' 8000
agent-device wait text 'No iOS reports received yet.' 8000
agent-device close

python3 - "$MUXIFY_E2E_ROOT/connect-log.txt" <<'PY'
import pathlib, re, sys
text = pathlib.Path(sys.argv[1]).read_text()
assert 'Launch started' in text, text[:4000]
assert 'App: Muxify' in text, text[:4000]
assert 'Saved logs unavailable' not in text, text[:4000]
summary = re.search(
    r'connections +Dev Host \[([0-9a-f]{4})\]: connect \d+\.\d s: ssh \d+\.\d, host-server start \d+\.\d, topics \d+\.\d$',
    text, re.M)
assert summary, 'no connect summary line:\n' + text[-4000:]
id = summary.group(1)
print(summary.group(0))
for needle in [
    rf'Dev Host \[{id}\]: open; ssh \d+\.\d s',
    rf'Dev Host \[{id}\]: Host Server: live in \d+\.\d s \(find muxify \d+\.\d, channel and hello \d+\.\d\)',
    rf'Dev Host \[{id}\]: Host Server: #\d+ subscribe snapshot: first item in \d+\.\d s, \d',
    rf'Dev Host \[{id}\]: Host Server: stderr: muxify server: ',
]:
    found = re.search(needle, text)
    assert found, f'no line matches {needle}'
    print(text[text.rfind('\n', 0, found.start()) + 1:text.find('\n', found.end())])
assert 'e2e Connect Log' not in text, 'a Topic title is in the Log'
print('The previous launch kept its Log, which tells the connect, one id joins its lines, and no Topic title is in it.')
PY
