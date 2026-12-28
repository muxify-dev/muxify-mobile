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
  agent="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)/node_modules/agent-device"
  version=$(node -p "require('$agent/package.json').version")
  runner="${TMPDIR:-/tmp}/muxify-xcui-runner-$version"
  project="$runner/apple/runner/AgentDeviceRunner"
  # A copy that lost its project file, as to a clean of the temp folder, is made again.
  if [ ! -f "$project/AgentDeviceRunner.xcodeproj/project.pbxproj" ]; then
    rm -rf "$runner/apple"
    mkdir -p "$runner"
    cp -R "$agent/dist/apple" "$runner/apple"
    cp -R "$agent/apple/snapshot-bridge" "$runner/apple/snapshot-bridge"
  fi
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
# <log dir>/test.log, which goes with the sandbox, so the slow steps go to the
# suite's log too: a pass of command-keys once took 646 s, about 120 s for
# each hardware key, and left no word of where.
xcui_test() {
  local status=0
  xcodebuild test-without-building "${XCUI_ARGS[@]}" "$@" >"$XCUI_LOGS/test.log" 2>&1 || status=$?
  xcui_slow_steps
  return "$status"
}

# xcui_slow_steps: each XCTest step of the test log that took over 10 s, and
# the line that ended it, then XCTest's own words for a wait that gave up.
xcui_slow_steps() {
  awk '
    match($0, /^ *t = *[0-9.]+s/) {
      split(substr($0, RSTART, RLENGTH), t, "=")
      now = t[2] + 0
      if (seen && now - last > 10) printf "slow XCTest step, %ds: %s\n  then: %s\n", now - last, before, $0
      last = now; before = $0; seen = 1
    }
  ' "$XCUI_LOGS/test.log" | sed 's/  */ /g'
  grep -iE "failed to (wait|get).*idle|animations? complete|quiescence" "$XCUI_LOGS/test.log" | sort | uniq -c | head -5 || true
  return 0
}

# xcui_failures: the lines of the test log that say why a test failed.
xcui_failures() {
  grep -E "error|failed|XCTAssert|crashed|Skipped" "$XCUI_LOGS/test.log" | grep -v "^Test Suite" | head -20
}
