#!/bin/bash
# e2e: drawing:window-pick
# e2e proves: `src/tmux/held-pick.ts` `src/tmux/show-window.ts` `src/tmux/attach.ts` `src/components/terminal-header.tsx` `src/components/title-sheet.tsx` `src/hooks/use-title-sheet.ts` `src/domain/inline-notice.ts` `src/app/terminal.tsx`

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail
. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

ROOT=$MUXIFY_E2E_ROOT
DEVICE=${MUXIFY_E2E_DEVICE:?}
DATA=${MUXIFY_E2E_UI_STATE%/*}
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/window-pick.failure}
SHOTS=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$SHOTS" || exit 1
fail() { echo "FAIL: $1"; exit 1; }
sandbox_socket() {
  [ "${TMUX_TMPDIR:-}" = "$ROOT" ] && [ -z "${TMUX:-}${TMUX_PANE:-}" ] || fail "expected an isolated sandbox"
  case "$ROOT" in /private/tmp/muxify-e2e.*|/tmp/muxify-e2e.*) ;; *) fail "unexpected sandbox path" ;; esac
  case "$(tmux display -p '#{socket_path}')" in "$ROOT"/*) ;; *) fail "expected the sandbox socket" ;; esac
}
sandbox_socket
trap 'agent-device close >/dev/null 2>&1 || true' EXIT

# Keep the tmux server and all three Windows alive. Only this sandbox loses its SSH listener.
descendants() {
  local child
  for child in $(pgrep -P "$1"); do
    echo "$child"
    descendants "$child"
  done
}
stops() { grep -rhF '"text":"Connection ended: ' "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }
link_lost() { [ "$(stops)" -gt "$1" ]; }
stop_link() {
  local pid before
  before=$(stops)
  if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ] && declare -F link_fault >/dev/null; then
    link_fault on connection.drops '{"downMs":"until-end"}' || exit 1
    wait_until 20 "the Attach to lose the link" link_lost "$before" || fail "the Connection stayed up"
    return
  fi
  pid=$(cat "$ROOT/sshd.pid") || fail "no sandbox sshd"
  [[ "$pid" =~ ^[0-9]+$ ]] && [ "$pid" -gt 1 ] || fail "invalid sandbox pid"
  ps -p "$pid" -o command= | grep -Fq "$ROOT/sshd_config" || fail "expected the sandbox listener"
  kill $(descendants "$pid") "$pid" 2>/dev/null
  wait_until 20 "the Attach to lose the link" link_lost "$before" || fail "the Connection stayed up"
}
start_link() {
  if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ] && declare -F link_fault >/dev/null; then
    link_fault off connection.drops || exit 1
    return
  fi
  /usr/sbin/sshd -f "$ROOT/sshd_config" -E "$ROOT/sshd.log" || fail "sandbox sshd did not start"
  wait_until 5 "the SSH listener" nc -z 127.0.0.1 "$(awk '/^Port /{print $2}' "$ROOT/sshd_config")" || fail "no listener"
}
capture() {
  agent-device wait stable 500 "$(attach_ms 10)" >/dev/null || fail "screen did not settle"
  agent-device snapshot --json >"$SHOTS/$1.json" || fail "missing tree for $1"
  xcrun simctl io "$DEVICE" screenshot "$SHOTS/$1.png" || fail "no picture for $1"
}
pick() {
  agent-device press 'id="header-title"' >/dev/null || fail "no title"
  agent-device wait 'label="Close Choose"' "$(attach_ms 10)" >/dev/null || fail "no Title Sheet"
  agent-device wait stable 500 "$(attach_ms 10)" >/dev/null || fail "the sheet did not settle"
  agent-device press "role=button label=\"$1\"" >/dev/null || fail "no Window $1"
  agent-device wait "label=\"$1 waits · Cancel\"" "$(attach_ms 10)" >/dev/null || fail "no waiting title for $1"
}
active() { [ "$(tmux display -p -t '=0:' '#{window_name}')" = "$1" ]; }
painted() { tmux capture-pane -pt "$1" | grep -q 'kept row'; }
paint() {
  tmux send-keys -t "$1" 'for n in {1..100}; do printf "\033[38;2;0;255;255mkept row %03d\033[0m\n" "$n"; done' Enter || fail "could not draw the rows"
  wait_until 6 "the reference rows" painted "$1" || fail "the rows did not reach tmux"
}

tmux rename-window -t '=0:0' api || fail "no initial Window"
logs=$(tmux new-window -dP -F '#{window_id}' -t '=0:' -n logs) || fail "could not make logs"
web=$(tmux new-window -dP -F '#{window_id}' -t '=0:' -n web-dev) || fail "could not make web-dev"
attach_session 0
# A second selection could hide a brief jump to logs from a final-state check.
tmux set-hook -g after-select-window 'set-option -gaF @visited "#{window_name},"' || fail "could not record Window picks"
paint '=0:0'
capture before
stop_link
pick logs
capture logs
agent-device press 'id="header-pick"' >/dev/null || fail "Cancel took no tap"
agent-device wait absent 'id="header-pick"' "$(attach_ms 8)" >/dev/null || fail "Cancel kept the waiting title"
active api || fail "Cancel selected a Window"
pick logs
pick web-dev
capture newest
active api || fail "a pick moved before the reconnect"
start_link
wait_until 90 "web-dev alone to open" active web-dev || fail "the newest pick did not open"
agent-device wait 'id="pane-command"' "$(attach_ms 15)" >/dev/null || fail "the ordinary title did not return"
paint "$web"
capture opened
visited=$(tmux show-options -gqv @visited)
[[ "$visited" == *web-dev,* && "$visited" != *logs,* ]] || fail "unexpected selections: $visited"
stop_link
pick logs
sandbox_socket
tmux kill-window -t "$logs" || fail "could not close logs on the sandbox"
start_link
agent-device wait 'label="logs is closed"' "$(attach_ms 90)" >/dev/null || fail "no closed Window message"
capture closed
active web-dev || fail "a closed Window moved the user"
cat e2e/lib/Screen.swift e2e/window-pick/appearance.swift | swift - "$SHOTS" || fail "the title or Pane did not match"
echo "PASS: Cancel cleared the pick. Only web-dev opened. Photos in $SHOTS"
