# XCUITest for the e2e suites that need XCUITest itself, sourced by a suite.
# Two things need it: a hardware key (`typeKey` is the only way to send one to
# the simulator), and a tap on a screen with many text views, where
# agent-device's press probes each text input before the tap and runs out of
# time (callstack/agent-device#5429).
#
# A suite's test is compiled into a copy of agent-device's runner, whose
# project takes every Swift file in its test folder. The copy and its build
# outlive the sandbox, keyed by agent-device's version, so a second run
# rebuilds only what changed.
#
# Each suite runs the runner under a bundle id of its own: with agent-device's
# id, iOS kills one of the two runners, because the agent-device daemon keeps
# its runner on the simulator after `agent-device close`.

# xcui_build <test.swift> <name> <log dir>: builds the runner with the test, as
# dev.muxify.e2e.<name>. Its log is <log dir>/build.log.
xcui_build() {
  local agent version runner project
  agent="$(npm root -g)/agent-device"
  version=$(node -p "require('$agent/package.json').version")
  runner="${TMPDIR:-/tmp}/muxify-xcui-runner-$version"
  if [ ! -d "$runner/apple" ]; then
    mkdir -p "$runner"
    cp -R "$agent/dist/apple" "$runner/apple"
    cp -R "$agent/apple/snapshot-bridge" "$runner/apple/snapshot-bridge"
  fi
  project="$runner/apple/runner/AgentDeviceRunner"
  cp "$1" "$project/AgentDeviceRunnerUITests/"
  XCUI_LOGS=$3
  mkdir -p "$XCUI_LOGS"
  XCUI_ARGS=(-project "$project/AgentDeviceRunner.xcodeproj" -scheme AgentDeviceRunner
    -destination "id=$MUXIFY_E2E_DEVICE" -derivedDataPath "$runner/dd"
    "AGENT_DEVICE_IOS_RUNNER_APP_BUNDLE_ID=dev.muxify.e2e.$2")
  echo "Building the runner with the $2 test"
  xcodebuild build-for-testing "${XCUI_ARGS[@]}" >"$XCUI_LOGS/build.log" 2>&1 \
    || { grep -E "error:" "$XCUI_LOGS/build.log" | head -20; return 1; }
}

# xcui_test <xcodebuild options>: runs the tests that the options name, such as
# -only-testing AgentDeviceRunnerUITests/<Class>/<test>. Its log is
# <log dir>/test.log.
xcui_test() {
  xcodebuild test-without-building "${XCUI_ARGS[@]}" "$@" >"$XCUI_LOGS/test.log" 2>&1
}

# xcui_failures: the lines of the test log that say why a test failed.
xcui_failures() {
  grep -E "error|failed|XCTAssert|crashed|Skipped" "$XCUI_LOGS/test.log" | grep -v "^Test Suite" | head -20
}
