# The way into a Session for a suite: Home, the Host Screen, the Session's
# row, and the Terminal Screen, with nothing left moving. Source it after
# e2e/wait.sh. The suite sets `fail`, and APP and DEVICE when they differ
# from dev.muxify.app and the booted simulator.
#
#   . "$(dirname "$0")/wait.sh"
#   . "$(dirname "$0")/lib/attach.sh"
#   attach_session "$SESSION" "${device[@]}"
#
# Each call ends only when the open has settled (e2e/lib/open-settled.sh). On
# the simulator the open raises the full keyboard and drops it again about a
# second later, and a press, a drag or a read in that second is lost or reads
# the wrong moment. So no suite acts on the screen before this returns. A
# suite does not write its own copy of this flow, and e2e/check-sleeps.sh
# fails on an `attach()` in a suite.
#
# The arguments after the Session's name go to each agent-device call, such
# as `--udid <UDID>` or `--session <name>`. The waits scale with
# MUXIFY_E2E_TIME_SCALE, as wait_until does.
#
# A suite that must act between two of the steps calls them apart:
# host_screen_open, then session_open.
#
# The app's Log says "physical keyboard disconnected" once for each launch of
# the app, so the settle is proved for the first open after a launch only.
# host_screen_open launches the app, and takes the time that session_open
# reads the Log from. An open without a launch before it is not covered.

. "$(dirname "${BASH_SOURCE[0]}")/open-settled.sh"

# <seconds> as the milliseconds that `agent-device wait` takes, scaled.
attach_ms() {
  echo $(( $(decimal_ms "$1") * $(decimal_ms "${MUXIFY_E2E_TIME_SCALE:-1}") / 1000 ))
}

# Relaunches the app, opens the Host Dev Host from Home, and waits until the
# Host Screen stands still. Home stays under the Host Screen until the push
# ends, and it has a row of each Session too, so a press before that can land
# on Home. The time of the launch goes to ATTACH_SINCE, for session_open: the
# keyboard of the open can move before the press on the Session's row.
host_screen_open() {  # [agent-device flags...]
  ATTACH_SINCE=$(now_ms)
  agent-device close "$@" >/dev/null 2>&1
  agent-device open "${APP:-dev.muxify.app}" --platform ios --relaunch "$@" >/dev/null 2>&1
  # A text wait, not a wait for the row's label: with the label wait, the
  # selection suite read an empty edit menu in 3 of 5 runs, and with this one
  # in none. agent-device then reads the rest of the launch through XCTest,
  # which leaves the edit menu out.
  agent-device wait text "Dev Host" "$(attach_ms 25)" "$@" >/dev/null 2>&1 || fail "no Dev Host on Home"
  agent-device press 'label="Host Dev Host"' "$@" >/dev/null 2>&1
  agent-device wait 'label="Host Options"' "$(attach_ms 15)" "$@" >/dev/null 2>&1 || fail "the Host Screen did not open"
  agent-device wait stable 500 "$(attach_ms 8)" "$@" >/dev/null 2>&1
}

# Presses the Session's row on the Host Screen and returns when the open has
# settled: the header shows a program, which it does only once the Attach is
# connected, and the app's Log has the keyboard of the open come and go since
# the launch of host_screen_open, so no keyboard of an earlier launch counts.
# The row is not a failure when it is missing from the snapshot,
# because agent-device's XCTest snapshot, which it falls back to under load,
# can leave the rows out while they show: the press says if there is none.
session_open() {  # <session> [agent-device flags...]
  local session=$1
  shift
  agent-device wait "label=\"Session $session\"" "$(attach_ms 15)" "$@" >/dev/null 2>&1
  APP=${APP:-dev.muxify.app}
  DEVICE=${DEVICE:-${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}}
  agent-device press "label=\"Session $session\"" "$@" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' "$(attach_ms 20)" "$@" >/dev/null 2>&1 \
    || fail "the header never showed a program, so the Attach never connected"
  wait_until 10 "the open to settle, the keyboard up and down again" open_settled "$ATTACH_SINCE" \
    || fail "the open did not settle: the app's Log has no keyboard that came and went"
  agent-device wait stable 500 "$(attach_ms 8)" "$@" >/dev/null 2>&1
}

# From Home to a settled Terminal Screen of the Session.
attach_session() {  # <session> [agent-device flags...]
  local session=$1
  shift
  host_screen_open "$@"
  session_open "$session" "$@"
}
