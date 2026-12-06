#!/bin/bash
#
# A suite waits for what it asserts, never for a fixed time. Source this file:
#
#   . "$(dirname "$0")/wait.sh"
#   window_is() { [ "$(window_now)" = "$1" ]; }
#   wait_until 10 "the Window is 0 1" window_is "0 1"
#
# The command must read the state itself. In `wait_until 10 "…" [ "$(window_now)" = "0 1" ]`
# the shell runs window_now once, before the wait, so every try compares that
# first value. e2e/check-sleeps.sh fails on that shape.
#
# wait_until runs the command every 0.2 s until it succeeds, for up to
# <seconds> × MUXIFY_E2E_TIME_SCALE. On a timeout it prints what it waited for
# and the command's last output, and returns 1, so a suite can add
# `|| fail "..."`.
#
# A fixed `sleep` is only for proving that something does NOT happen, and then
# it carries an `# absence:` comment that says what must stay away. See
# e2e/README.md and e2e/check-sleeps.sh.

wait_until() {  # <seconds> <what> <command...>
  local seconds=$1 what=$2 output deadline
  shift 2
  deadline=$(python3 -c 'import sys, time; print(time.time() + float(sys.argv[1]) * float(sys.argv[2]))' \
    "$seconds" "${MUXIFY_E2E_TIME_SCALE:-1}")
  while :; do
    output=$("$@" 2>&1) && return 0
    python3 -c 'import sys, time; sys.exit(time.time() < float(sys.argv[1]))' "$deadline" && break
    sleep 0.2
  done
  echo "wait_until: no \"$what\" after ${seconds}s × ${MUXIFY_E2E_TIME_SCALE:-1}" >&2
  [ -z "$output" ] || echo "  last output: ${output:0:300}" >&2
  return 1
}
