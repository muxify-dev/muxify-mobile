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
# <seconds> × MUXIFY_E2E_TIME_SCALE. It reads the clock in bash (EPOCHREALTIME,
# bash 5), not with a python3 for each try. On a timeout it prints what it waited for
# and the command's last output, and returns 1, so a suite can add
# `|| fail "..."`.
#
# A fixed `sleep` is only for proving that something does NOT happen, and then
# it carries an `# absence:` comment that says what must stay away. See
# e2e/README.md and e2e/check-sleeps.sh.

wait_until() {  # <seconds> <what> <command...>
  local seconds=$1 what=$2 output deadline
  shift 2
  deadline=$(( $(now_ms) + $(decimal_ms "$seconds") * $(decimal_ms "${MUXIFY_E2E_TIME_SCALE:-1}") / 1000 ))
  while :; do
    output=$("$@" 2>&1) && return 0
    (( $(now_ms) < deadline )) || break
    sleep 0.2
  done
  echo "wait_until: no \"$what\" after ${seconds}s × ${MUXIFY_E2E_TIME_SCALE:-1}" >&2
  [ -z "$output" ] || echo "  last output: ${output:0:300}" >&2
  return 1
}

# The clock in milliseconds, from bash itself: a poll every 0.2 s starts no process for it.
now_ms() {
  local now=${EPOCHREALTIME/[.,]/}
  echo $(( ${now:-$(date +%s)000000} / 1000 ))
}

# A decimal number, such as 10, 1.5 or .25, times 1000.
decimal_ms() {
  local whole=${1%%.*} fraction=
  [[ $1 != *.* ]] || fraction=${1#*.}
  fraction=${fraction}000
  echo $(( 10#${whole:-0} * 1000 + 10#${fraction:0:3} ))
}

# Applies the order changes that wait, with Show in the Waiting changes button's menu (ADR 0088): a suite whose Host changes the Board while the app shows it
# (ADR 0083) sees the change. It does nothing and returns 1 when the bar has no Waiting changes button or its menu has no Show.
# It opens the menu and presses the item "Show N changes from <Host>".
press_show() {
  local at
  agent-device is exists 'label="Waiting changes"' >/dev/null 2>&1 || return 1
  agent-device press 'label="Waiting changes"' --settle >/dev/null 2>&1 || return 1
  at=$(agent-device snapshot --json 2>/dev/null | python3 -c '
import json, re, sys
try:
    nodes = json.load(sys.stdin)["data"]["nodes"]
except Exception:
    sys.exit(1)
for n in nodes:
    if re.fullmatch(r"Show \d+ changes? from .+", n.get("label") or ""):
        r = n["rect"]
        # Show is the first item. When agent-device reads the tree through XCTest, the whole menu has its label and frame.
        print(int(r["x"] + r["width"] / 2), int(r["y"] + min(r["height"] / 2, 36)))
        sys.exit(0)
sys.exit(1)') || { agent-device press 'label="Waiting changes"' --settle >/dev/null 2>&1; return 1; }
  # shellcheck disable=SC2086
  agent-device press $at --settle >/dev/null 2>&1
}
