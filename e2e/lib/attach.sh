# The way into a Session for a suite: Dev Host's section on Home, the Session's
# row, and the Terminal Screen, with nothing left moving. Source it after
# e2e/wait.sh. The suite sets `fail`, and APP and DEVICE when they differ
# from dev.muxify.app and the booted simulator.
#
#   . "$(dirname "$0")/wait.sh"
#   . "$(dirname "$0")/lib/attach.sh"
#   attach_session "$SESSION" "${device[@]}"
#
# Each call ends only when the open has settled (e2e/lib/open-settled.sh): the
# keyboard is where the open's Keyboard Intent puts it. A press, a drag or a
# read before that can land while the keyboard moves. So no suite acts on the
# screen before this returns. A suite does not write its own copy of this
# flow, and e2e/check-sleeps.sh fails on an `attach()` in a suite.
#
# The arguments after the Session's name go to each agent-device call, such
# as `--udid <UDID>` or `--session <name>`. The waits scale with
# MUXIFY_E2E_TIME_SCALE, as wait_until does.
#
# A suite that must act between two of the steps calls them apart:
# host_screen_open, then session_open.
#
# open_settled reads the app's Log from the launch of host_screen_open on, so
# the first open after a launch is covered. An open without a launch before it
# is not.

. "$(dirname "${BASH_SOURCE[0]}")/open-settled.sh"

# <seconds> as the milliseconds that `agent-device wait` takes, scaled.
attach_ms() {
  echo $(( $(decimal_ms "$1") * $(decimal_ms "${MUXIFY_E2E_TIME_SCALE:-1}") / 1000 ))
}

# Relaunches the app and waits until Dev Host's section on Home stands still.
# Home lists every Host's Board in its own section, so there is no Host Screen
# to open: the Session rows are on Home already. A press before the section
# has read the Host can land on a row that is about to move, so the wait is for
# the section's Options and then for the screen to stop, and it turns Home to
# its Sessions view. The time of the
# launch goes to ATTACH_SINCE, for session_open: the keyboard of the open can
# move before the press on the Session's row.
host_screen_open() {  # [agent-device flags...]
  ATTACH_SINCE=$(now_ms)
  agent-device close "$@" >/dev/null 2>&1
  agent-device open "${APP:-dev.muxify.app}" --platform ios --relaunch "$@" >/dev/null 2>&1
  # A text wait, not a wait for the row's label: with the label wait, the
  # selection suite read an empty edit menu in 3 of 5 runs, and with this one
  # in none. agent-device then reads the rest of the launch through XCTest,
  # which leaves the edit menu out.
  agent-device wait text "Dev Host" "$(attach_ms 25)" "$@" >/dev/null 2>&1 || fail "no Dev Host on Home"
  agent-device wait 'label="Options for Dev Host"' "$(attach_ms 15)" "$@" >/dev/null 2>&1 || fail "no section for Dev Host on Home"
  agent-device wait stable 500 "$(attach_ms 8)" "$@" >/dev/null 2>&1
  # Home opens on the Board, where a Session is under its Topic or No Topic,
  # which is shut. The Sessions view lists each Session of the Host as a row.
  # HOME_VIEW=Board keeps the Board for a suite about Topic cards.
  agent-device press "label=\"${HOME_VIEW:-Sessions}\"" "$@" >/dev/null 2>&1
  agent-device wait stable 500 "$(attach_ms 8)" "$@" >/dev/null 2>&1
}

# Presses the Session's row on the Host Screen and returns when the open has
# settled: the header shows a program, which it does only once the Attach is
# connected, and open_settled holds for the app's Log since the launch of
# host_screen_open, so no keyboard of an earlier launch counts.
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
  wait_until 10 "the open to settle" open_settled "$ATTACH_SINCE" \
    || fail "the open did not settle: the app's Log has no Keyboard Intent settled by the open, with the keyboard where it says"
  agent-device wait stable 500 "$(attach_ms 8)" "$@" >/dev/null 2>&1
}

# From Home to a settled Terminal Screen of the Session.
attach_session() {  # <session> [agent-device flags...]
  local session=$1
  shift
  host_screen_open "$@"
  session_open "$session" "$@"
}
