#!/bin/bash
# e2e: journey:send-after-long
#
# A message sent from the docked Composer while the newest row of the Chat
# View is a long answer shows at once as a Pending Message, as after a short
# one (e2e/chat-view.sh, step 4). Against the sandbox's Topic Ship, whose Pane
# A runs the fake `claude` (e2e/lib/transcript.sh):
#
#   1  an assistant answer of 5 KB comes in and shows to its last word
#   2  a Send from the docked Composer reaches Pane A, and the Pending Message
#      with its text shows at the bottom
#
# Step 2 fails today, so the escape record below is open and e2e/run.sh gives
# a failure the verdict XFAIL. Pane A gets the text, and the list holds the
# Pending Message as its newest row with the offset at the bottom, but the
# screen shows the middle of the long answer and the tree has no
# `chat-pending` (Question 12 in .scratch/test-strategy/questions.md). The fix
# sets the record to fixed and moves this check into chat-view.sh.
#
# escape date: 2026-12-06
# escape bug: after a 5 KB answer, a message sent from the docked Composer shows no Pending Message
# escape found: full-run
# escape layer: e2e
# escape state: open

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:?run it through e2e/run.sh, or set MUXIFY_E2E_DEVICE}
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

snap_once() {
  agent-device snapshot --json >"$SNAPSHOT" 2>/dev/null \
    && python3 -I -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 15 "a snapshot of the screen" snap_once; }
# Holds when a new snapshot has a text, label or value with $1 in it.
shows() {
  snap && python3 -I - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
sys.exit(0 if any(sys.argv[2] in (n.get(key) or "") for n in nodes for key in ("label", "text", "value")) else 1)
PY
}
exists() { agent-device is exists "$1" >/dev/null 2>&1; }
until_true() { wait_until "${2:-10}" "$1" eval "$1"; }

# The Chat View on, as chat-view.sh sets it.
python3 -I - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY

seed_ship || fail "could not seed Ship"
tmux select-pane -t "$PANE_A"

agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 25000 >/dev/null || fail "no Dev Host"
agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
agent-device wait 'label="Topic Ship"' 15000 >/dev/null || fail "no Topic Ship on the Host Screen"
agent-device press 'label="Topic Ship"' >/dev/null 2>&1
agent-device wait 'id="chat-view"' 20000 >/dev/null 2>&1 || fail "no Chat View"

echo "== 1  a 5 KB answer comes in"
append_assistant "SUITE-WHOLE-START $(printf 'This adds one step. %.0s' $(seq 250))SUITE-WHOLE-END"
until_true 'shows SUITE-WHOLE-END' 10 || fail "the 5 KB answer does not show to its end"
echo "ok: the 5 KB answer shows to its end"

echo "== 2  a Send from the docked Composer shows the Pending Message"
OUT="$MUXIFY_E2E_ROOT/pane-a.out"
: >"$OUT"
# Pane A's tty echoes what reaches it, so the file proves the Send arrived.
tmux pipe-pane -O -t "$PANE_A" "cat >> '$OUT'"
agent-device fill 'id="composer-input"' "SUITE-AFTER-LONG" >/dev/null 2>&1 || fail "could not type into the docked Composer"
agent-device press 'label="Send"' >/dev/null 2>&1
until_true 'grep -qF SUITE-AFTER-LONG "$OUT"' 5 || fail "Pane A did not get the text"
tmux pipe-pane -t "$PANE_A"
until_true 'exists "id=\"chat-pending\"" && shows SUITE-AFTER-LONG' 5 \
  || fail "the sent text reached Pane A, but no Pending Message shows"
echo "ok: the sent text shows as a Pending Message"

agent-device close >/dev/null 2>&1
echo "PASS"
