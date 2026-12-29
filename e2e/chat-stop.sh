#!/bin/bash
# e2e: seam:agent-input
# e2e proves: `src/chat/stop.ts` `src/hooks/use-stop.ts` `src/composer/composer-panel.tsx`
#
# Stop in the docked Composer of the Chat View, against a sandboxed Muxify on this
# Mac (see e2e/sandbox.sh). It needs a Host CLI with the `conversation` capability:
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     scripts/ios-sim run iphone -- bash e2e/chat-stop.sh
#
# Topic Ship has Pane A, whose fake `claude` is `cat` in raw mode: every byte that
# reaches the Pane lands in $KEYS, so the suite sees the Esc. The Status is working.
#
#   1  a tap on Stop sends one Esc into the Pane and the button says Stopping…,
#      off, with the Status still working
#   2  an interrupt Entry in the Transcript (what Claude Code writes on Esc) takes
#      Stopping… away
#
# Jest proves the rest of Stop: Stop and Send in the round button
# (src/composer/composer-panel.test.tsx), Stop away after an interrupt Entry
# while the Status stays working, Stop back after a new user Entry, and Stop
# only while the Status is working (src/chat/stop.test.ts,
# src/hooks/use-stop.test.tsx).

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/lib/open-settled.sh"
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

# The app's Settings for this run: the Chat View on (it is off by default), and the Board tab, where Topic cards are.
python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY

: >"$KEYS"
[ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/cat "$MUXIFY_E2E_ROOT/claude"
SHIP_AGENT_LINE="stty raw -echo; exec $MUXIFY_E2E_ROOT/claude >>$KEYS"
seed_ship || fail "could not seed Ship"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
OPENED=$(now_ms)
agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
show 'label="Home view"' 25000 || fail "no Dev Host"
show 'label="Topic Ship"' || fail "no Topic Ship on Home"
agent-device press 'role=button label="Topic Ship"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
show 'id="chat-view"' 20000 || fail "Ship has no Chat View"
# The Composer moves up and back with the keyboard of the open: a tap on Stop then lands where Stop was.
wait_until 10 "the open to settle, the keyboard up and down again" open_settled "$OPENED" \
  || fail "the open did not settle: the app's Log has no keyboard that came and went"

STOP='role="button" label="Stop"'
STOPPING='label="Stopping…"'

echo "== 1  a tap sends one Esc and the button says Stopping…"
show "$STOP" || fail "no Stop button while the Status is working"
exists 'id="composer-input"' || fail "the Chat View has no docked Composer"
. "$HERE/lib/needs-link.sh"
needs_link "$STOP" chat-view
[ -z "$(keys)" ] || fail "an offline Stop sent a key"
agent-device press "$STOP" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 15 "one Esc in the Pane" keys_are 1b || fail "the Pane did not get exactly one Esc: '$(keys)'"
show "$STOPPING" 10000 || fail "no Stopping… after the tap"
agent-device press "$STOPPING" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# absence: a tap on the off button must send no second Esc
sleep 2
[ "$(keys)" = 1b ] || fail "Stopping… sent another key: '$(keys)'"

echo "== 2  an interrupt Entry ends the request"
append_user "[Request interrupted by user]"
wait_until 15 "Stopping… to go" gone "$STOPPING" || fail "Stopping… stayed after the interrupt Entry"

echo "ok"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
