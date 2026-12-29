#!/bin/bash
# e2e: drawing:split-deadline
# e2e proves: `src/components/placeholder-pane.tsx` `src/hooks/use-terminal-actions.ts` `src/outbox/verb-lane.ts` `src/outbox/outbox.ts` `modules/pane-core/ios/LaneBridge.swift` `modules/pane-core/ios/core/Sources/TmuxPanes/SplitLane.swift`
[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail
HERE=$(dirname "$0")
. "$HERE/wait.sh"
. "$HERE/slow-launch.sh"
. "$HERE/lib/attach.sh"
. "$HERE/lib/grip.sh"

ROOT=$MUXIFY_E2E_ROOT
DEVICE=${MUXIFY_E2E_DEVICE:?}
APP=dev.muxify.app
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/split-deadline.failure}
SHOTS=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
fail() { echo "FAIL: $1"; exit 1; }
[ "${TMUX_TMPDIR:-}" = "$ROOT" ] && [ -z "${TMUX:-}${TMUX_PANE:-}" ] || fail "expected an isolated sandbox"
case "$ROOT" in /private/tmp/muxify-e2e.*|/tmp/muxify-e2e.*) ;; *) fail "unexpected sandbox path" ;; esac
case "$(tmux display -p '#{socket_path}')" in "$ROOT"/*) ;; *) fail "expected the sandbox socket" ;; esac
mkdir -p "$SHOTS" || fail "cannot save screen evidence"
trap 'agent-device close >/dev/null 2>&1; [ -z "$RELAY" ] || kill "$RELAY" 2>/dev/null' EXIT

descendants() {
  local child
  for child in $(pgrep -P "$1"); do
    echo "$child"
    descendants "$child"
  done
}
stopped() { ! kill -0 "$1" 2>/dev/null; }
stop_link() {
  local pid
  pid=$(cat "$ROOT/sshd.pid") || fail "no sandbox sshd"
  [[ "$pid" =~ ^[0-9]+$ ]] && [ "$pid" -gt 1 ] || fail "invalid sandbox pid"
  ps -p "$pid" -o command= | grep -Fq "$ROOT/sshd_config" || fail "expected the sandbox listener"
  kill $(descendants "$pid") "$pid" 2>/dev/null
  wait_until 5 "sandbox sshd to stop" stopped "$pid" || fail "sandbox sshd did not stop"
}
restore_link() {
  /usr/sbin/sshd -f "$ROOT/sshd_config" -E "$ROOT/sshd.log" || fail "sandbox sshd did not start"
  wait_until 5 "sandbox sshd to listen" nc -z 127.0.0.1 "$(awk '/^Port /{print $2}' "$ROOT/sshd_config")" || fail "no sshd"
  if agent-device is exists 'role=button label="Try now"' >/dev/null 2>&1; then
    agent-device press 'role=button label="Try now"' >/dev/null || fail "Try now failed"
  fi
}
capture() {
  agent-device snapshot --json >"$SHOTS/$1.json" || fail "no tree for $1"
  xcrun simctl io "$DEVICE" screenshot "$SHOTS/$1.png" || fail "no picture for $1"
}
words() { agent-device wait "label=\"$1\"" "$(attach_ms "$2")" >/dev/null || fail "no $1"; }
press() { agent-device press "role=button label=\"$1\"" >/dev/null || fail "cannot press $1"; }
split() { grip_slot_11 || fail "no Split from Grip"; }
panes() { [ "$(tmux display-message -p -t 0:0 '#{window_panes}')" = "$1" ]; }
finished() { agent-device wait absent 'id="placeholder-pane"' "$(attach_ms 40)" >/dev/null || fail "the Placeholder stayed"; }

grip_slot_11_is split-down
DATA=$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents
slow_link
attach_session 0
panes 1 || fail "expected one Pane"
capture before

echo "1/3  The link is down before the tap. The same frame waits, expires and accepts a retry."
simulated=no
if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ] && declare -F link_fault >/dev/null; then
  simulated=yes
  link_fault on connection.drops '{"downMs":"until-end"}' || exit 1
else
  stop_link
fi
wait_until 30 "the first reconnect" bash -c 'agent-device snapshot | grep -Eq "Reconnecting|Host not answering|Try now"' || fail "the phone did not see the break"
split
words "New Pane waits" 8
capture waiting
words "Not split: no link for 30 s" 40
capture expired
panes 1 || fail "tmux split without a link"
press "Try again"
words "Waiting for link…" 8
capture retry
if [ "$simulated" = yes ]; then
  link_fault off connection.drops || exit 1
else
  restore_link
fi
wait_until 30 "one Split after retry" panes 2 || fail "the retry did not split"
finished
panes 2 || fail "the expired tap also ran"

echo "2/3  The phone sends a Split. The relay loses the line and tmux has no receipt."
agent-device wait stable 500 "$(attach_ms 10)" >/dev/null || fail "the new Pane did not settle"
capture afterRetry
hold_link
split
words "Splitting…" 8
capture sending
stop_link
release_link
words "Not known yet" 40
capture unknown
panes 2 || fail "the held line reached tmux"
restore_link
words "Not split: no link for 30 s" 50
panes 2 || fail "the old Split ran after 30 seconds"
press "Close"
finished

echo "3/3  A Pane one line high has no room for a Split down."
tmux resize-window -t 0:0 -y 3 || fail "cannot make the two Panes one line high"
capture beforeRefusal
split
words "No space for a new Pane" 12
capture refused
press "Close"
finished
panes 2 || fail "a refused Split made a Pane"
{ cat "$HERE/lib/Screen.swift" "$HERE/split-deadline/appearance.swift"; } | swift - "$SHOTS" || fail "the frames or colours changed"
echo "PASS: Split deadlines, retry and refusal. Pictures in $SHOTS"
