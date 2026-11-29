#!/bin/bash
#
# From a hardware keyboard: ⇧⌘C switches the Chat View and the Terminal View,
# and a printable key in the Chat View types into its docked Composer. Topic
# Ship is seeded as in e2e/chat-view.sh. It runs on the iPad or the iPhone
# simulator.
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     ios-sim run ipad -- bash e2e/chat-view-keys.sh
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

echo "Building the runner with the chat-view-keys test"
xcodebuild build-for-testing -project "$PROJECT/AgentDeviceRunner.xcodeproj" -scheme AgentDeviceRunner \
  -destination "id=$MUXIFY_E2E_DEVICE" -derivedDataPath "$RUNNER/dd" > "$LOGS/build.log" 2>&1 \
  || { grep -E "error:" "$LOGS/build.log" | head -20; exit 1; }

echo "Pressing ⇧⌘C, then printable keys"
if xcodebuild test-without-building -project "$PROJECT/AgentDeviceRunner.xcodeproj" -scheme AgentDeviceRunner \
  -destination "id=$MUXIFY_E2E_DEVICE" -derivedDataPath "$RUNNER/dd" \
  -only-testing AgentDeviceRunnerUITests/ChatViewKeysTests > "$LOGS/test.log" 2>&1; then
  echo "PASS: ⇧⌘C switched to the Terminal View and back, and keys typed into the docked Composer"
else
  grep -E "error|failed|XCTAssert|crashed" "$LOGS/test.log" | grep -v "^Test Suite" | head -20
  KEPT="${MUXIFY_E2E_KEEP:-${TMPDIR:-/tmp}}/muxify-chat-view-keys-test.log"
  cp "$LOGS/test.log" "$KEPT" && echo "The whole test log: $KEPT"
  echo "FAIL: see the lines above"
  exit 1
fi
