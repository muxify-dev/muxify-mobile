#!/bin/bash
# e2e: focus:composer
#
# The docked Composer takes the keyboard by the same rule as the Pane's Surface,
# against a sandboxed Muxify on this Mac (see e2e/sandbox.sh). It needs a Host CLI
# with the `conversation` capability:
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     ios-sim run iphone -- bash e2e/chat-composer-focus.sh
#
# Topic Ship has Pane A with a fake Agent and a conversation, which opens in the Chat View, and so
# does Topic Fresh, with a fake Agent and no conversation. A Session opens with the Keyboard Intent
# open: the Agent's first answer settles it, down for a conversation to read and up for a new Agent.
#
#   1  the Chat View opens with no keyboard
#   2  a tap on the docked Composer raises the keyboard
#   3  the Terminal View keeps the keyboard, and so does the switch back, with
#      the cursor in the Composer: text typed then lands in its field
#   4  the Keyboard item of Options takes the keyboard down, and a switch to the
#      Terminal View and back does not bring it back
#   5  a tap on the Composer raises it again, and the Terminal View keeps it
#   6  Topic Fresh has a new Agent with an empty conversation: opening it puts
#      the keyboard in the Composer, which a Session with a conversation (1) does not

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

fail() { echo "FAIL: $*"; agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

exists() { agent-device is exists "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
gone() { ! exists "$1"; }
show() { agent-device wait "$1" "${2:-15000}" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
press() { agent-device press "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
# The software keyboard shows when its space key does.
KEYBOARD='label="space"'
# Holds when the docked Composer's field holds $1, on a new snapshot.
draft_has() {
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$SNAPSHOT" 2>/dev/null && python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
field = [n for n in nodes if n.get("identifier") == "composer-input"]
sys.exit(0 if any(sys.argv[2] in (n.get(key) or "") for n in field for key in ("label", "text", "value")) else 1)
PY
}
# Takes the keyboard down by the Keyboard item of Options.
keyboard_down() {
  press 'label="Options"'
  show 'role="button" label="Keyboard"' 10000 || fail "no Keyboard item in Options"
  press 'role="button" label="Keyboard"'
  wait_until 10 "the keyboard to go" gone "$KEYBOARD" || fail "the keyboard stayed after the Keyboard item"
}
# Shows the Terminal View, then the Chat View again.
there_and_back() {
  press 'label="Terminal View"'
  show 'role="text-view" editable=true' || fail "no Terminal View"
  press 'label="Chat View"'
  show 'id="chat-view"' || fail "no Chat View after the switch back"
}

python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY

seed_ship || fail "could not seed Ship"
seed_fresh || fail "could not seed Fresh"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
show 'label="Host Dev Host"' 25000 || fail "no Dev Host"
press 'label="Host Dev Host"'
show 'label="Topic Ship"' || fail "no Topic Ship on the Host Screen"
press 'label="Topic Ship"'
show 'id="composer-input"' 20000 || fail "Ship has no docked Composer"
# The debug build's warning toast covers the bar at the bottom.
# Over the keyboard it would tap a key: the keyboard is up when a physical keyboard is in use.
# absence: the keyboard takes about a second to come up, and no later step waits for it
sleep 3
exists 'label="space"' || agent-device react-native dismiss-overlay "${DEVICE_ARGS[@]}" >/dev/null 2>&1

echo "== 1  the Chat View opens with no keyboard, unless a physical keyboard is in use"
# The simulator reports the Mac's keyboard as a physical keyboard at launch, and
# then the Composer takes the keyboard, as the Pane does. Either way the run goes
# on from the keyboard down, by the Keyboard item of Options.
# absence: with no physical keyboard the keyboard must stay away, and it has no signal of its own
sleep 3
if exists "$KEYBOARD"; then
  echo "(a physical keyboard is in use: the Composer took the keyboard)"
  agent-device type "q" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 10 "the typed text in the Composer" draft_has q || fail "the Composer did not have the cursor with a physical keyboard in use"
  keyboard_down
fi

echo "== 2  a tap on the docked Composer raises the keyboard"
# A warning toast of the debug build can come back over the bar and take the tap.
# Over the keyboard it would tap a key: the keyboard is up when a physical keyboard is in use.
exists 'label="space"' || agent-device react-native dismiss-overlay "${DEVICE_ARGS[@]}" >/dev/null 2>&1
press 'id="composer-input"'
show "$KEYBOARD" 10000 || fail "no keyboard after a tap on the Composer"

echo "== 3  the views keep the keyboard, and the Composer has the cursor"
press 'label="Terminal View"'
show 'role="text-view" editable=true' || fail "no Terminal View"
# absence: the keyboard must not drop on the switch
sleep 2
exists "$KEYBOARD" || fail "the Terminal View lost the keyboard"
press 'label="Chat View"'
show 'id="chat-view"' || fail "no Chat View after the switch back"
show "$KEYBOARD" 10000 || fail "the Chat View lost the keyboard"
agent-device type "zz" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 10 "the typed text in the Composer" draft_has zz || fail "the Composer did not have the cursor after the switch back"

echo "== 4  the Keyboard item takes the keyboard down, and the switch does not bring it back"
keyboard_down
there_and_back
# absence: the keyboard must not come back by itself with the intent down
sleep 2
gone "$KEYBOARD" || fail "the keyboard came back after a switch with the intent down"

echo "== 5  a tap raises it again, and the Terminal View keeps it"
press 'id="composer-input"'
show "$KEYBOARD" 10000 || fail "no keyboard after the second tap"
press 'label="Terminal View"'
show 'role="text-view" editable=true' || fail "no Terminal View"
# absence: the keyboard must not drop on the switch
sleep 2
exists "$KEYBOARD" || fail "the Terminal View lost the keyboard after the second tap"

echo "== 6  a new Agent with an empty conversation opens with the keyboard in the Composer"
# The Intent is down for Ship's conversation (1) and up for Fresh's empty one, whatever the Intent was before:
# a Session that the user opens settles its own.
agent-device back "${DEVICE_ARGS[@]}" >/dev/null 2>&1
show 'label="Topic Fresh"' 15000 || fail "no way back to the Host Screen"
press 'label="Topic Fresh"'
show 'id="composer-input"' 20000 || fail "Fresh has no docked Composer"
show "$KEYBOARD" 15000 || fail "a new Agent with an empty conversation opened with no keyboard"
agent-device type "new" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 10 "the typed text in the Composer" draft_has new || fail "the Composer did not have the cursor in the new Agent's Chat View"

echo "ok"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
