#!/bin/bash
# e2e: seam:ios-keyboard
# e2e proves: `src/components/key-row.tsx` `src/hooks/use-keyboard.ts` `src/domain/keyboard.ts` `src/domain/typing.ts` `modules/keyboard-snapshot/*`
[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -euo pipefail
: "${MUXIFY_E2E_DEVICE:?Set MUXIFY_E2E_DEVICE to a simulator UDID}"
. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/open-settled.sh"
DEVICE=$MUXIFY_E2E_DEVICE APP=dev.muxify.app
ad() { agent-device "$@" --session muxify-keyboard-check; }
trap 'ad close >/dev/null 2>&1 || true' EXIT
# Presses an item of the open Options menu. The Key Row has a Panes and a
# Keyboard button too, under the menu. Some trees list them, and the label of
# the menu's cell comes and goes, so no selector picks the item alone: the
# item's button is the one whose parent is a cell.
press_menu_item() {
  local ref
  ref=$(ad snapshot --json | python3 -I -c 'import json, sys
nodes = json.load(sys.stdin)["data"]["nodes"]
kind = {n["index"]: n.get("kind") for n in nodes}
print(next(n["ref"] for n in nodes if n.get("label") == sys.argv[1] and kind.get(n.get("parentIndex")) == "cell"))' "$1")
  ad press "@$ref" --settle
}
# The sandbox turns minimization off, which makes iOS show the full keyboard over a connected one and
# the Key Row come back (e2e/keyboard-latch.sh). Here the keyboard is the one in use.
xcrun simctl spawn "$MUXIFY_E2E_DEVICE" defaults write com.apple.keyboard.preferences AutomaticMinimizationEnabled -bool true
OPENED=$(now_ms)
ad open dev.muxify.app --platform ios --udid "$MUXIFY_E2E_DEVICE" --relaunch
ad wait 'label="Host Dev Host"' 15000
ad press 'label="Host Dev Host"'
ad wait 'label="Session 0"' 15000
ad press 'label="Session 0"'
ad wait 'id="pane-command"' 20000
# The tree and the Log below must show the same moment. On the simulator the
# open raises the full keyboard and drops it again (ADR 0043), so the tree is
# read once that has happened, and the Log has its last word.
wait_until 10 "the open to settle, the keyboard up and down again" open_settled "$OPENED" \
  || { echo "FAIL: the keyboard of the open did not come and go"; exit 1; }
ad snapshot --json > "$MUXIFY_E2E_ROOT/keyboard-tree.json"
# The newest launch's Log file, as keyboard-latch.sh reads it, in place of the Copy log item of Options
# (which src/hooks/use-copy-log.ts and e2e/connect-log.sh prove). The file takes the state a moment after it is said.
LOGS="$(xcrun simctl get_app_container "$MUXIFY_E2E_DEVICE" dev.muxify.app data)/Documents/muxify-logs"
launch_log() {
  python3 -I - "$LOGS" <<'LOG'
import json, pathlib, sys
files = sorted(pathlib.Path(sys.argv[1]).glob('*.jsonl'), key=lambda f: f.stat().st_mtime)
for line in files[-1].read_text().splitlines() if files else []:
    entry = json.loads(line)
    if entry.get('kind') == 'entry':
        print(f"{entry['tag']} {entry['text']}")
LOG
}
has_keyboard_state() { [ -n "$(launch_log | grep 'physical keyboard ' || true)" ]; }
wait_until 15 "the keyboard state in the Log" has_keyboard_state || { echo "FAIL: the Log has no native keyboard state"; exit 1; }
launch_log > "$MUXIFY_E2E_ROOT/keyboard-app.log"
python3 - "$MUXIFY_E2E_ROOT" <<'PY'
import json,pathlib,sys
root=pathlib.Path(sys.argv[1])
nodes=json.loads((root/'keyboard-tree.json').read_text())['data']['nodes']
log=(root/'keyboard-app.log').read_text()
print('\n'.join(l for l in log.splitlines() if 'physical keyboard' in l or 'container ' in l))
states=[line for line in log.splitlines() if 'physical keyboard ' in line]
assert states, 'No native keyboard state in the Log'
connected=states[-1].endswith('physical keyboard connected')
row=any(n.get('label','').lower()=='escape' for n in nodes)
assert row != connected, (row,connected)
print('Key Row matches native physical keyboard presence.')
# The end state, not every step: on a stale report (the simulator always has
# one) the Pane takes the keyboard, and gives it back when the full software
# keyboard shows that the report is stale.
focus=[l for l in log.splitlines() if l.endswith(('keyboard: focus', 'keyboard: blur'))]
print('\n'.join(focus))
assert bool(focus) and focus[-1].endswith('focus') == connected or not focus and not connected, (focus, connected)
print('The active Pane takes the keyboard on Attach only with a physical keyboard.' if connected
      else 'Without a physical keyboard, Attach leaves the on-screen keyboard down.')
PY
ad press 'label="Options"' --settle
press_menu_item Panes
ad wait 'role=button label="Close Panes"' 8000
ad press 'role=button label="Close Panes"' --settle
ad press 'label="Options"' --settle
press_menu_item Keyboard
ad snapshot --json > "$MUXIFY_E2E_ROOT/keyboard-after.json"
echo "Panes and Keyboard are available through Options."
ad close
