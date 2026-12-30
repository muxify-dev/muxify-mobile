#!/bin/bash
# e2e: seam:ssh-host-key
# e2e proves: `src/domain/late-run.ts` `src/domain/cover.ts` `src/hooks/use-cover-action.ts` `src/ssh/host-connections.ts` `src/tmux/attach.ts` `src/components/notice-layer.tsx` `src/components/host-key-question.tsx`

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail
. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"
. "$(dirname "$0")/host-screen.sh"

ROOT=$MUXIFY_E2E_ROOT
DEVICE=${MUXIFY_E2E_DEVICE:?}
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/changed-host-key.failure}
SHOTS=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$SHOTS" || exit 1
fail() { echo "FAIL: $1"; exit 1; }
[ "${TMUX_TMPDIR:-}" = "$ROOT" ] && [ -z "${TMUX:-}${TMUX_PANE:-}" ] || fail "expected an isolated sandbox"
case "$ROOT" in /private/tmp/muxify-e2e.*|/tmp/muxify-e2e.*) ;; *) fail "unexpected sandbox path" ;; esac
case "$(tmux display -p '#{socket_path}')" in "$ROOT"/*) ;; *) fail "expected the sandbox socket" ;; esac
trap 'agent-device close >/dev/null 2>&1 || true' EXIT

# Only the sandbox listener and its own connections stop. The Pane and its shell survive.
descendants() {
  local child
  for child in $(pgrep -P "$1"); do
    echo "$child"
    descendants "$child"
  done
}
stopped() { ! kill -0 "$1" 2>/dev/null; }
replace_sandbox_key() {
  local pid port
  pid=$(cat "$ROOT/sshd.pid") || fail "no sandbox sshd"
  [[ "$pid" =~ ^[0-9]+$ ]] && [ "$pid" -gt 1 ] || fail "invalid sandbox pid"
  ps -p "$pid" -o command= | grep -Fq "$ROOT/sshd_config" || fail "expected the sandbox listener"
  port=$(awk '/^Port /{print $2}' "$ROOT/sshd_config")
  ssh-keygen -q -t ed25519 -N '' -f "$ROOT/key-$1" || fail "could not make the next sandbox key"
  kill $(descendants "$pid") "$pid" 2>/dev/null
  wait_until 5 "sandbox sshd to stop" stopped "$pid" || fail "sandbox sshd did not stop"
  mv "$ROOT/key-$1" "$ROOT/host_key" && mv "$ROOT/key-$1.pub" "$ROOT/host_key.pub" || fail "could not change the sandbox key"
  /usr/sbin/sshd -f "$ROOT/sshd_config" -E "$ROOT/sshd.log" || fail "sandbox sshd did not start"
  wait_until 5 "sandbox sshd on port $port" nc -z 127.0.0.1 "$port" || fail "sandbox sshd did not answer"
}

change_key() {
  if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then
    replace_sandbox_key "$1"
  else
    link_fault on connection.key-changed || fail "could not simulate the changed key"
  fi
  agent-device wait 'role=button label="Review"' "$(attach_ms 45)" >/dev/null || fail "no question about the changed key"
  agent-device wait 'role=button label="Go Home"' "$(attach_ms 8)" >/dev/null || fail "no Go Home"
}

trusted_key() {
  python3 -I - "${MUXIFY_E2E_UI_STATE%/*}/muxify-records.json" <<'PY'
import json, sys
records = json.load(open(sys.argv[1]))
hosts = {h["id"] for h in records["hosts"] if h["address"] in ("localhost", "127.0.0.1")}
print(next(f["value"] for f in records["fingerprints"] if f["hostId"] in hosts))
PY
}

capture() {
  agent-device wait stable 500 "$(attach_ms 10)" >/dev/null || fail "the screen did not settle"
  agent-device snapshot --json >"$SHOTS/$1.json" || fail "no accessibility tree for $1"
  xcrun simctl io "$DEVICE" screenshot "$SHOTS/$1.png" || fail "no picture for $1"
}

# A real tap by position reaches the same place even when the button is disabled.
tap_tab() {
  local x y
  read -r x y < <(python3 -I - "$SHOTS/$1.json" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))['data']['nodes']
r = next(n['rect'] for n in nodes if n['type'] == 'Button' and n.get('label') == 'tab')
print(round(r['x'] + r['width']/2), round(r['y'] + r['height']/2))
PY
  ) || fail "no Tab on the Key Row"
  agent-device press "$x" "$y" >/dev/null || fail "could not press Tab"
}

# The cyan lines are a visible position reference. The program records every byte a tap sends.
cat >"$ROOT/reader" <<'SH'
for n in {1..300}; do printf '\033[38;2;0;255;255mPane text %03d\033[0m\n' "$n"; done
stty -icanon -echo min 1 time 0
exec cat >keys
SH
tmux send-keys -t 0:0.0 'bash reader' Enter || fail "could not start the reader"
wait_until 10 "the reader to start" test -f "$ROOT/keys" || fail "the reader did not start"
attach_session 0
# Only rows read before the break are available without trusting the new key.
agent-device gesture pan 200 390 0 135 300 >/dev/null || fail "could not read earlier rows"
agent-device wait 'id="scroll-position"' "$(attach_ms 8)" >/dev/null || fail "no live Scrollback"
capture earlier
agent-device press 'role=button label="Jump to latest"' >/dev/null || fail "could not return to live output"
agent-device wait absent 'id="scroll-position"' "$(attach_ms 8)" >/dev/null || fail "still reading earlier rows"
capture before
original=$(trusted_key) || fail "no saved key for Dev Host"
echo "1/2  The changed Host key leaves the same text on screen, with local Scrollback."
change_key first
capture changed
tap_tab changed
agent-device gesture pan 200 390 0 170 300 >/dev/null || fail "the Pane did not take a drag"
agent-device wait 'id="scroll-position"' "$(attach_ms 8)" >/dev/null || fail "Scrollback did not move"
agent-device gesture pan 200 390 0 220 300 >/dev/null || fail "could not reach the oldest saved row"
agent-device wait 'label="Older output needs the link"' "$(attach_ms 8)" >/dev/null || fail "no limit at the oldest saved row"
capture scrolled
agent-device press 'role=button label="Jump to latest"' >/dev/null || fail "could not return to the prompt"
agent-device wait absent 'id="scroll-position"' "$(attach_ms 8)" >/dev/null || fail "still in Scrollback"
[ ! -s "$ROOT/keys" ] || fail "the Pane received input before acceptance"
[ "$(trusted_key)" = "$original" ] || fail "the key changed without consent"
agent-device press 'role=button label="Review"' >/dev/null || fail "could not review the key"
agent-device wait 'role=button label="Accept new key"' "$(attach_ms 8)" >/dev/null || fail "no key decision"
[ "$(trusted_key)" = "$original" ] || fail "Review alone accepted the key"
capture review
expected=$(ssh-keygen -lf "$ROOT/host_key.pub" | awk '{print $2}')
[ -n "$expected" ] && python3 -c 'import json,sys; sys.exit(not any(sys.argv[1] in n.get("label","") for n in json.load(open(sys.argv[2]))["data"]["nodes"]))' "$expected" "$SHOTS/review.json" || fail "Review omitted the sandbox fingerprint"
agent-device press 'role=button label="Accept new key"' >/dev/null || fail "could not accept the sandbox key"
agent-device wait absent 'label="Accept new key"' "$(attach_ms 10)" >/dev/null || fail "the warning stayed after acceptance"
agent-device wait 'id="pane-command"' "$(attach_ms 20)" >/dev/null || fail "the Pane did not reconnect"
if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ]; then
  link_fault off connection.key-changed || fail "could not end the changed key test"
fi
capture accepted
[ ! -s "$ROOT/keys" ] || fail "a refused tap ran on acceptance"
tap_tab accepted
wait_until 8 "the accepted Tab to reach the Pane" test -s "$ROOT/keys" || fail "Tab never reached the Pane"
printf '\t' | cmp - "$ROOT/keys" || fail "the Pane did not get exactly one Tab"
{ cat "$(dirname "$0")/lib/Screen.swift" "$(dirname "$0")/changed-host-key/appearance.swift"; } | swift - "$SHOTS" || fail "the warning or text did not match"
echo "2/2  Go Home leaves without accepting the next key."
accepted=$(trusted_key) || fail "the accepted key was not saved"
[ "$accepted" = "$expected" ] || fail "the saved fingerprint is not the sandbox key"
if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then
  [ "$accepted" != "$original" ] || fail "the original key stayed after acceptance"
else
  [ "$accepted" = "$original" ] || fail "the simulated change replaced the real fingerprint"
fi
change_key second
agent-device press 'role=button label="Go Home"' >/dev/null || fail "could not press Go Home"
wait_until 10 "Home on top" home_on_top || fail "Go Home did not leave the Terminal"
printf '\t' | cmp - "$ROOT/keys" || fail "the Pane received more input"
[ "$(trusted_key)" = "$accepted" ] || fail "Go Home trusted the next key"
echo "PASS: the changed key kept the Pane readable, with input only after acceptance. Pictures in $SHOTS"
