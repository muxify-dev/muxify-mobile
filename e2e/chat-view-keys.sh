#!/bin/bash
# e2e: focus:composer
#
# From a hardware keyboard: ⇧⌘C switches the Chat View and the Terminal View,
# a printable key in the Chat View types into its docked Composer, and there ↩
# sends while ⇧↩ and ⌥↩ make a new line, and ↩ that confirms an input method
# sends nothing. Topic
# Ship is seeded as in e2e/chat-view.sh. It runs on the iPad or the iPhone
# simulator.
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     ios-sim run ipad -- bash e2e/chat-view-keys.sh
#
# MUXIFY_E2E_ONLY=<test name> runs that one test of the first group and stops.
#
# The UI half is e2e/chat-view-keys/ChatViewKeysTests.swift. XCUITest's
# `typeKey` is the only way to send a hardware key to the simulator, so the
# test is compiled into a copy of agent-device's runner, as e2e/command-keys.sh
# does.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -euo pipefail
: "${MUXIFY_E2E_DEVICE:=${SIMULATOR_UDID:?Run this through ios-sim run ipad, or set MUXIFY_E2E_DEVICE to a simulator UDID}}"

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"

python3 - "$(xcrun simctl get_app_container "$MUXIFY_E2E_DEVICE" dev.muxify.app data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY
seed_ship

AGENT_DEVICE="$(npm root -g)/agent-device"
VERSION=$(node -p "require('$AGENT_DEVICE/package.json').version")
RUNNER="${TMPDIR:-/tmp}/muxify-command-keys-runner-$VERSION"
if [ ! -d "$RUNNER/apple" ]; then
  mkdir -p "$RUNNER"
  cp -R "$AGENT_DEVICE/dist/apple" "$RUNNER/apple"
  cp -R "$AGENT_DEVICE/apple/snapshot-bridge" "$RUNNER/apple/snapshot-bridge"
fi
PROJECT="$RUNNER/apple/runner/AgentDeviceRunner"
cp "$HERE/chat-view-keys/ChatViewKeysTests.swift" "$PROJECT/AgentDeviceRunnerUITests/"
LOGS="$MUXIFY_E2E_ROOT/chat-view-keys"
mkdir -p "$LOGS"

# A bundle id of its own, as in command-keys.sh: with agent-device's id, iOS
# kills one of the two runners, because the agent-device daemon keeps its
# runner on the simulator after `agent-device close`.
RUNNER_ID=(AGENT_DEVICE_IOS_RUNNER_APP_BUNDLE_ID=dev.muxify.e2e.chat-view-keys)

echo "Building the runner with the chat-view-keys test"
xcodebuild build-for-testing -project "$PROJECT/AgentDeviceRunner.xcodeproj" -scheme AgentDeviceRunner \
  -destination "id=$MUXIFY_E2E_DEVICE" -derivedDataPath "$RUNNER/dd" "${RUNNER_ID[@]}" > "$LOGS/build.log" 2>&1 \
  || { grep -E "error:" "$LOGS/build.log" | head -20; exit 1; }

# Runs the tests named by the xcodebuild options in "$@", and stops the suite with their failures.
run_tests() {
  if ! xcodebuild test-without-building -project "$PROJECT/AgentDeviceRunner.xcodeproj" -scheme AgentDeviceRunner \
    -destination "id=$MUXIFY_E2E_DEVICE" -derivedDataPath "$RUNNER/dd" "${RUNNER_ID[@]}" "$@" > "$LOGS/test.log" 2>&1; then
    grep -E "error|failed|XCTAssert|crashed" "$LOGS/test.log" | grep -v "^Test Suite" | head -20
    KEPT="${MUXIFY_E2E_KEEP:-${TMPDIR:-/tmp}}/muxify-chat-view-keys-test.log"
    cp "$LOGS/test.log" "$KEPT" && echo "The whole test log: $KEPT"
    echo "FAIL: see the lines above"
    exit 1
  fi
}

echo "Pressing ⇧⌘C, printable keys, ↩, ⇧↩ and ⌥↩"
run_tests -only-testing "AgentDeviceRunnerUITests/ChatViewKeysTests${MUXIFY_E2E_ONLY:+/$MUXIFY_E2E_ONLY}" \
  -skip-testing AgentDeviceRunnerUITests/ChatViewKeysTests/testEnterConfirmsTheInputMethod
echo "PASS: ⇧⌘C switched the views, keys typed into the docked Composer, ↩ sent, ⇧↩ and ⌥↩ made new lines, ↩ sent no blank Draft"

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
