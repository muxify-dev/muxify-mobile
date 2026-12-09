#!/bin/bash
# e2e: focus:split
# e2e proves: `src/tmux/input-lane.ts` `src/tmux/verb-guard.ts` `src/hooks/use-shown-verbs.ts` `src/hooks/use-terminal-actions.ts` `src/domain/typing.ts`
#
# The keyboard after a split: the new Pane takes it, and the keys typed on
# the way there reach the new Pane and never the old one (ADR 0039).
#
# What this proves, against the sandbox's Session 0:
#
#   1  with the keyboard up on Pane A, Split → puts the keyboard on the new
#      Pane: it stays up, and the app's Log has no keyboard that went down
#      on the way (ADR 0057: the new Surface takes it in the mount that
#      removes the old one). The new Pane is the active one, and a key typed
#      at once after the tap, before the new Pane is painted, reaches it
#   2  with the keyboard down, a Pane swipe leaves it down
#
# Jest proves the rest. src/tmux/attach.test.ts ("while a Pane is being
# made") proves that no key typed on the way reaches Pane A, and
# src/hooks/use-shown-verbs.test.tsx proves that the header says "Splitting
# the Pane…" from the tap until tmux answers.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Host instead: the active Pane and
# what each Pane shows, from tmux.
#
# The keys go in on the software keyboard, key by key at its frame, because
# the keyboard is what is under test. See `key_at` in e2e/regressions.sh for
# why `agent-device type` is not used.
#
# Requires a booted simulator with a software keyboard.
#   MUXIFY_E2E_DEVICE=<simulator UDID> bash e2e/split-focus.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
SESSION=0
WINDOW="$SESSION:0"
KEY=q
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

active_pane() { on_host "tmux display-message -p -t '$WINDOW' '#{pane_id}'"; }
pane_text() { on_host "tmux capture-pane -p -t '$1'"; }

# The frame of a button or key, as `x y width height`, or nothing when it is not on screen.
frame_of() {
  agent-device snapshot --json 2>/dev/null | LABEL="$1" python3 -c "
import json, os, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n['type'] in ('Key', 'Button') and (n.get('label') or '').lower() == os.environ['LABEL'].lower():
        r = n['rect']
        print(round(r['x']), round(r['y']), round(r['width']), round(r['height']))
        break
"
}

# Presses the middle of a key of the software keyboard, or of a button.
press_at() {
  local x y w h
  read -r x y w h <<<"$(frame_of "$1")"
  [ -n "${x:-}" ] || fail "no $1 on screen"
  agent-device press "$((x + w / 2))" "$((y + h / 2))" >/dev/null 2>&1
}

keyboard_up() { [ -n "$(frame_of return)" ]; }
keyboard_down() { ! keyboard_up; }
# The open first moves the keyboard by a read that can be stale. The simulator
# says that a hardware keyboard is connected, so the app focuses the Pane for
# it; the full keyboard that rises proves the read stale, the Key Row shows,
# and the keyboard goes down again (ADR 0043). A check of the keyboard in
# that moment sees one that is about to go. The open is settled when the Key
# Row shows and the keyboard is down.
open_settled() { [ -n "$(frame_of Keyboard)" ] && keyboard_down; }
# The keyboard lines of the app's Log from $1 (ms since the epoch) on that say
# the software keyboard is gone: the drop that a split must not make.
keyboard_drops() {
  python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-logs" "$1" <<'PY'
import json, pathlib, sys
for file in sorted(pathlib.Path(sys.argv[1]).glob("*.jsonl")):
    for line in file.read_text().splitlines():
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if record.get("kind") == "entry" and record.get("tag") == "keyboard" and record.get("at", 0) >= int(sys.argv[2]) \
                and "software none" in record.get("text", ""):
            print(record["text"])
PY
}
# The Pane holds the prompt and nothing else.
bare_prompt() { [ "$(pane_text "$1" | grep -v '^$')" = '$' ]; }
pane_has() { pane_text "$1" | grep -q "$2"; }
new_pane_active() { [ "$(active_pane)" != "$OLD" ]; }
active_is() { [ "$(active_pane)" = "$1" ]; }

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
  agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
    || fail "the header never showed a program, so the Attach never connected"
}

echo "0/2  a Session with one Window and one Pane at a prompt, the keyboard up"
on_host "tmux kill-window -a -t '$WINDOW' 2>/dev/null; tmux kill-pane -a -t '$WINDOW' 2>/dev/null; true"
on_host "tmux send-keys -t '$WINDOW' C-c; tmux send-keys -t '$WINDOW' 'clear' Enter"
OLD=$(active_pane)
wait_until 5 "a bare prompt in the Pane" bare_prompt "$OLD" || fail "the Pane did not clear: $(pane_text "$OLD" | tail -3)"
attach
wait_until 10 "the open to settle, the Key Row up and the keyboard down" open_settled || fail "the open did not settle: no Key Row, or the keyboard stayed up"
for _ in 1 2 3; do
  keyboard_up && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 5 "the keyboard to rise" keyboard_up 2>/dev/null && break
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"

echo "1/2  Split → puts the keyboard on the new Pane, with the key typed on the way"
agent-device press 'label="Options"' >/dev/null 2>&1
agent-device wait 'label="Split Pane"' 8000 >/dev/null 2>&1 || fail "no Split Pane in Options"
agent-device press 'label="Split Pane"' >/dev/null 2>&1
agent-device wait 'label="Split →"' 8000 >/dev/null 2>&1 || fail "no Split → in Split Pane"
TAPPED_MS=$(python3 -c 'import time; print(int(time.time() * 1000))')
agent-device press 'label="Split →"' >/dev/null 2>&1
# At once, before the new Pane is painted. A key that finds the keyboard gone
# is lost to the test, not to the app, so the wait is for the keyboard.
wait_until 3 "the keyboard for the new Pane" keyboard_up || fail "the keyboard did not stay up for the new Pane"
press_at "$KEY"
wait_until 10 "a new active Pane" new_pane_active || fail "tmux did not make a new active Pane"
NEW=$(active_pane)
# The first key reaches the new Pane only after the app has moved to it.
wait_until 10 "the key in the new Pane" pane_has "$NEW" "$KEY" \
  || fail "the key typed before the paint did not reach the new Pane $NEW: $(pane_text "$NEW" | grep -v '^$' | tail -3)"
agent-device wait stable 500 8000 >/dev/null 2>&1
keyboard_up || fail "the keyboard is not up on the new Pane after it painted"
DROPS=$(keyboard_drops "$TAPPED_MS")
[ -z "$DROPS" ] || fail "the keyboard went down on the way to the new Pane: $DROPS"
echo "     the keyboard is up, $NEW is the active Pane and has the $KEY"

echo "2/2  with the keyboard down, a Pane swipe leaves it down"
agent-device press 'label="Keyboard"' >/dev/null 2>&1
wait_until 5 "the keyboard to go down" keyboard_down || fail "the Keyboard button did not dismiss the keyboard"
agent-device gesture pan 320 400 -220 0 300 >/dev/null 2>&1
wait_until 10 "the old Pane to be active" active_is "$OLD" || fail "the swipe did not go to the other Pane"
# absence: the keyboard that a Pane swipe must not raise
sleep 2
keyboard_up && fail "a Pane swipe raised the keyboard that the user had dismissed"
echo "     the swipe moved to $OLD and the keyboard stayed down"

agent-device close >/dev/null 2>&1
echo "PASS"
