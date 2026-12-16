#!/bin/bash
# e2e: focus:composer
# e2e proves: `src/keyboard/key-commands.tsx` `src/keyboard/keyboard-shortcuts.ts` `src/composer/native-input.tsx` `src/lib/chat-view-option.ts` `src/chat/chat-view-choice.ts` `modules/key-commands/*` `modules/composer-input/*` `e2e/chat-view-keys/*` `e2e/lib/xcui.sh`
#
# From a hardware keyboard: ⇧⌘C switches the Chat View and the Terminal View,
# a printable key in the Chat View types into its docked Composer, and there ↩
# sends while ⇧↩ and ⌥↩ make a new line, and ↩ that confirms an input method
# sends nothing. Topic
# Ship is seeded as in e2e/chat-view.sh. It runs on the iPad or the iPhone
# simulator.
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     scripts/ios-sim run ipad -- bash e2e/chat-view-keys.sh
#
# MUXIFY_E2E_ONLY=<test name> runs that one test of the first group and stops.
#
# Three XCUITest launches in all: the keys before focus with ⇧⌘C, the new lines
# with ↩ that sends, and the input method. Jest proves ↩ in an empty or blank
# field (src/composer/composer-panel.test.tsx), and the one burst of the first
# launch proves a printable key and the first key.
#
# The UI half is e2e/chat-view-keys/ChatViewKeysTests.swift, run through
# e2e/lib/xcui.sh: XCUITest's `typeKey` is the only way to send a hardware key
# to the simulator.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -euo pipefail
: "${MUXIFY_E2E_DEVICE:=${SIMULATOR_UDID:?Run this through scripts/ios-sim run ipad, or set MUXIFY_E2E_DEVICE to a simulator UDID}}"

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/lib/xcui.sh"

python3 - "$(xcrun simctl get_app_container "$MUXIFY_E2E_DEVICE" dev.muxify.app data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY
seed_ship

LOGS="$MUXIFY_E2E_ROOT/chat-view-keys"
xcui_build "$HERE/chat-view-keys/ChatViewKeysTests.swift" chat-view-keys "$LOGS"

# Runs the tests named by the xcodebuild options in "$@", and stops the suite with their failures.
run_tests() {
  if ! xcui_test "$@"; then
    xcui_failures
    KEPT="${MUXIFY_E2E_KEEP:-${TMPDIR:-/tmp}}/muxify-chat-view-keys-test.log"
    cp "$LOGS/test.log" "$KEPT" && echo "The whole test log: $KEPT"
    echo "FAIL: see the lines above"
    exit 1
  fi
}

echo "Pressing ⇧⌘C, printable keys, ↩, ⇧↩ and ⌥↩"
run_tests -only-testing "AgentDeviceRunnerUITests/ChatViewKeysTests${MUXIFY_E2E_ONLY:+/$MUXIFY_E2E_ONLY}" \
  -skip-testing AgentDeviceRunnerUITests/ChatViewKeysTests/testEnterConfirmsTheInputMethod
echo "PASS: keys typed into the docked Composer, ⇧⌘C switched the views, ⇧↩ and ⌥↩ made new lines, ↩ sent"

[ -z "${MUXIFY_E2E_ONLY:-}" ] || exit 0

# The simulator's keyboards are the user's: they come back when the suite ends, also when it fails.
keyboards() { xcrun simctl spawn "$MUXIFY_E2E_DEVICE" defaults "$1" -g AppleKeyboards "${@:2}"; }
SAVED_KEYBOARDS="$LOGS/keyboards.plist"
keyboards read > "$SAVED_KEYBOARDS" 2>/dev/null || rm -f "$SAVED_KEYBOARDS"
restore_keyboards() {
  if [ -f "$SAVED_KEYBOARDS" ]; then keyboards write "$(cat "$SAVED_KEYBOARDS")"; else keyboards delete 2>/dev/null || true; fi
}
trap restore_keyboards EXIT
keyboards write -array "ja_JP-Romaji@sw=QWERTY-Japanese;hw=Automatic"
echo "Composing with the Japanese Romaji input method, then ↩"
run_tests -only-testing AgentDeviceRunnerUITests/ChatViewKeysTests/testEnterConfirmsTheInputMethod
echo "PASS: ↩ confirmed the input method's text and sent nothing; the next ↩ sent"
