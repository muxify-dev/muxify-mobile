#!/bin/bash
# e2e: journey:shown-lists
# e2e proves: `src/app/chooser-lists.tsx` `src/components/title-chooser-section.tsx` `src/components/shown-lists-sections.tsx` `src/components/section-header.tsx` `src/components/more-rows.tsx` `src/settings/settings.ts` `src/components/home-hosts-menu.tsx`
[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -euo pipefail
APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ad() { agent-device "$@"; }
# From Settings: its Title chooser row of the Dev Host, under the sections above it.
open_chooser() {
  ad wait 'label="Settings"' 8000
  ad scroll down 0.5 --until 'label="Dev Host chooser" hittable=true' --max-passes 8 --settle
  ad press 'label="Dev Host chooser" hittable=true'
}
# Both screens call the button Back. Check which screen opened after each press.
return_home() {
  ad press 'role=button label="Back"' --settle
  ad wait 'label="Dev Host chooser"' 8000
  ad press 'role=button label="Back"' --settle
  ad wait 'label="Home view"' 15000
  ad wait 'label="Session 0"' 15000
}
DOCUMENTS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents"
python3 - "$DOCUMENTS" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
settings = json.loads((root / 'muxify-settings.json').read_text())
records = json.loads((root / 'muxify-records.json').read_text())
host = next(h for h in records['hosts'] if h['displayName'] == 'Dev Host')
settings.pop('chooserListPreferences', None)
(root / 'muxify-settings.json').write_text(json.dumps(settings))
PY
ad open "$APP" --platform ios --relaunch "${device[@]}"
ad wait 'label="Home view"' 15000
# That New Topic opens its sheet is src/topics/new-topic-journey.test.tsx.
ad press 'role=button label="Hosts"'
ad press 'role=button label="Dev Host"'
ad wait 'label="New Session"' 8000
ad snapshot --json > "$MUXIFY_E2E_ROOT/menu.json"
python3 - "$MUXIFY_E2E_ROOT/menu.json" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))['data']['nodes']
labels = [node.get('label') for node in nodes]
assert 'New Session' in labels and 'New Topic' in labels, labels
assert 'Configure chooser' not in labels, labels
assert 'Configure panels' not in labels, labels
print('Options for Dev Host has New Session and New Topic, and no Configure chooser.')
PY
# Settings, from the gear of Home, has the chooser of each Host: its Title chooser section.
# Back closes the open menu. A press on the gear behind it needs the gear in the snapshot, and agent-device's
# XCTest snapshot of an open menu has only the menu.
ad back
ad wait absent 'label="New Session"' 8000

# With no saved choice, Windows opens directly with no list selector: Jest
# proves it, in src/settings/chooser-preferences.test.ts and
# src/components/title-sheet.test.tsx.
ad press 'role=button label="Settings"'
open_chooser
ad wait 'id="chooser-hidden-sessions"' 8000
ad press 'id="chooser-hidden-sessions"'
ad wait 'id="chooser-shown-sessions"' 8000
return_home
ad press 'role=button label="Session 0"'
ad wait 'id="pane-command"' 20000
# A press while the push still moves can be lost.
ad wait stable 500 10000
ad press 'id="header-title"'
ad wait 'label="Sessions"' 8000
ad close
python3 - "$DOCUMENTS" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
settings = json.loads((root / 'muxify-settings.json').read_text())
records = json.loads((root / 'muxify-records.json').read_text())
host = next(h for h in records['hosts'] if h['displayName'] == 'Dev Host')
assert settings['chooserListPreferences'][host['id']] == ['windows', 'sessions'], settings
assert settings['homeTab'] == 'sessions', settings
settings['chooserListPreferences'][host['id']] = ['sessions', 'windows']
(root / 'muxify-settings.json').write_text(json.dumps(settings))
print('Chooser edit persists without changing the view of Home.')
PY
ad open "$APP" --platform ios --relaunch "${device[@]}"
ad wait 'label="Home view"' 15000
ad wait 'role=button label="Settings"' 8000
ad press 'role=button label="Settings"'
open_chooser
ad wait 'id="chooser-shown-sessions"' 8000
return_home
ad press 'role=button label="Session 0"'
ad wait 'id="pane-command"' 20000
ad press 'id="header-title"'
ad wait 'label="Sessions"' 8000
ad snapshot --json > "$MUXIFY_E2E_ROOT/chooser.json"
python3 - "$MUXIFY_E2E_ROOT/chooser.json" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))['data']['nodes']
labels = [n.get('label') for n in nodes]
assert labels.index('Sessions') < labels.index('Windows'), labels
assert 'Topics' not in labels, labels
print('Saved chooser order survives restart, and the chooser opens it too.')
PY
ad close
