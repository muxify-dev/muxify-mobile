#!/bin/bash
# e2e: seam:agent-input
#
# Stop in the docked Composer of the Chat View, against a sandboxed Muxify on this
# Mac (see e2e/sandbox.sh). It needs a Host CLI with the `conversation` capability:
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     ios-sim run iphone -- bash e2e/chat-stop.sh
#
# Topic Ship has Pane A, whose fake `claude` is `cat` in raw mode: every byte that
# reaches the Pane lands in $KEYS, so the suite sees the Esc. The Status is working.
#
#   1  the round button of the empty field is Stop; text in the field turns it
#      into Send, and it is Stop again once the text is sent
#   2  a tap on Stop sends one Esc into the Pane and the button says Stopping…,
#      off, with the Status still working
#   3  an interrupt Entry in the Transcript (what Claude Code writes on Esc) takes
#      Stopping… away, and Stop stays away while the Status stays working
#   4  a new user Entry brings Stop back
#   5  a Status other than working takes Stop away, and working brings it back

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
KEYS="$MUXIFY_E2E_ROOT/keys.log"

fail() { echo "FAIL: $*"; agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

exists() { agent-device is exists "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
gone() { ! exists "$1"; }
show() { agent-device wait "$1" "${2:-15000}" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
# The bytes that reached the fake Agent so far, as hex.
keys() { python3 -I -c 'import sys; print(open(sys.argv[1], "rb").read().hex())' "$KEYS" 2>/dev/null; }
keys_are() { [ "$(keys)" = "$1" ]; }
# Sets the Pane's Status, as the Host reads it from the Pane's option.
status() { tmux set -p -t "$PANE_A" @muxify_agent_status "$1"; }

# The app's Settings for this run: the Chat View on (it is off by default), and the Board tab, where Topic cards are.
python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY

: >"$KEYS"
[ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/cat "$MUXIFY_E2E_ROOT/claude"
SHIP_AGENT_LINE="stty raw -echo; exec $MUXIFY_E2E_ROOT/claude >>$KEYS"
seed_ship || fail "could not seed Ship"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
show 'label="Host Dev Host"' 25000 || fail "no Dev Host"
agent-device press 'label="Host Dev Host"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
show 'label="Topic Ship"' || fail "no Topic Ship on the Host Screen"
agent-device press 'label="Topic Ship"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
show 'id="chat-view"' 20000 || fail "Ship has no Chat View"

STOP='role="button" label="Stop"'
STOPPING='label="Stopping…"'

echo "== 1  Stop is the round button of the empty field"
show "$STOP" || fail "no Stop button while the Status is working"
exists 'id="composer-input"' || fail "the Chat View has no docked Composer"
# The debug build's warning toast covers the bar at the bottom.
# Over the keyboard it would tap a key: the keyboard is up when a physical keyboard is in use.
# absence: the keyboard takes about a second to come up, and no later step waits for it
sleep 3
exists 'label="space"' || agent-device react-native dismiss-overlay "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device fill 'id="composer-input"' "hello" --delay-ms 80 "${DEVICE_ARGS[@]}" || fail "could not type into the docked Composer"
show 'role="button" label="Send"' 10000 || fail "no Send once the field has text"
wait_until 10 "Stop to go while the field has text" gone "$STOP" || fail "Stop shows beside Send"
# Sending the text empties the field, so the round button is Stop again.
agent-device press 'role="button" label="Send"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 15 "the text in the Pane" keys_are 68656c6c6f0d || fail "the Pane did not get the text with one Enter: '$(keys)'"
show "$STOP" 10000 || fail "Stop did not come back with the field empty"
: >"$KEYS"

echo "== 2  a tap sends one Esc and the button says Stopping…"
agent-device press "$STOP" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 15 "one Esc in the Pane" keys_are 1b || fail "the Pane did not get exactly one Esc: '$(keys)'"
show "$STOPPING" 10000 || fail "no Stopping… after the tap"
agent-device press "$STOPPING" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# absence: a tap on the off button must send no second Esc
sleep 2
[ "$(keys)" = 1b ] || fail "Stopping… sent another key: '$(keys)'"

echo "== 3  an interrupt Entry ends the request, and Stop stays away"
append_user "[Request interrupted by user]"
wait_until 15 "Stopping… to go" gone "$STOPPING" || fail "Stopping… stayed after the interrupt Entry"
# absence: the Status is still working, and Stop must not come back because of it
sleep 2
gone "$STOP" || fail "Stop came back on the stale working Status"

echo "== 4  a new user Entry brings Stop back"
append_user "keep going"
show "$STOP" || fail "Stop did not come back after a new user Entry"

echo "== 5  a Status other than working takes Stop away"
status done
wait_until 15 "Stop to go with the Status done" gone "$STOP" || fail "Stop stayed with the Status done"
status working
show "$STOP" || fail "Stop did not come back with the Status working"

echo "ok"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
