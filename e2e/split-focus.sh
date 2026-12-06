#!/bin/bash
# e2e: focus:split
#
# The keyboard after a split: the new Pane takes it, and the keys typed on
# the way there reach the new Pane and never the old one (ADR 0039).
#
# What this proves, against the sandbox's Session 0:
#
#   1  with the keyboard up on Pane A, Split → puts the keyboard on the new
#      Pane: it stays up, and the new Pane is the active one
#   2  a key typed at once after the tap, before the new Pane is painted, and
#      keys typed after the paint, all run in the new Pane and none in A
#   3  with the keyboard down, a Pane swipe leaves it down
#   4  on a slow link (e2e/slow-launch.sh), the header says "Splitting the
#      Pane…" from the tap until tmux has made the Pane
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Host instead: the active Pane and
# what each Pane shows, from tmux.
#
# The keys go in on the software keyboard, key by key at its frame, because
# the keyboard is what is under test. See `key_at` in e2e/regressions.sh for
# why `agent-device type` is not used. The marker is a word the shell does not
# know, so the Pane that ran it says `command not found` with the marker in it.
#
# Requires a booted simulator with a software keyboard.
#   MUXIFY_E2E_DEVICE=<simulator UDID> bash e2e/split-focus.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SESSION=0
WINDOW="$SESSION:0"
MARKER=qzx
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

ROOT=$MUXIFY_E2E_ROOT
. "$(dirname "$0")/slow-launch.sh"
trap '[ -n "$RELAY" ] && kill $RELAY 2>/dev/null' EXIT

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

echo "0/3  a Session with one Window and one Pane at a prompt, the keyboard up"
on_host "tmux kill-window -a -t '$WINDOW' 2>/dev/null; tmux kill-pane -a -t '$WINDOW' 2>/dev/null; true"
on_host "tmux send-keys -t '$WINDOW' C-c; tmux send-keys -t '$WINDOW' 'clear' Enter"
OLD=$(active_pane)
# Step 2 reads the old Pane for the marker's keys, so the old text must go first.
wait_until 5 "a bare prompt in the Pane" bare_prompt "$OLD" || fail "the Pane did not clear: $(pane_text "$OLD" | tail -3)"
attach
for _ in 1 2 3; do
  keyboard_up && break
  # The React Native warning toast covers the Keyboard button and takes the press.
  agent-device react-native dismiss-overlay >/dev/null 2>&1
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 5 "the keyboard to rise" keyboard_up 2>/dev/null && break
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"

echo "1/3  Split → puts the keyboard on the new Pane"
agent-device press 'label="Options"' >/dev/null 2>&1
agent-device wait 'label="Split Pane"' 8000 >/dev/null 2>&1 || fail "no Split Pane in Options"
agent-device press 'label="Split Pane"' >/dev/null 2>&1
agent-device wait 'label="Split →"' 8000 >/dev/null 2>&1 || fail "no Split → in Split Pane"
agent-device press 'label="Split →"' >/dev/null 2>&1
# At once, before the new Pane is painted. A key that finds the keyboard gone
# is lost to the test, not to the app, so the wait is for the keyboard.
wait_until 3 "the keyboard for the new Pane" keyboard_up || fail "the keyboard did not stay up for the new Pane"
press_at "${MARKER:0:1}"
wait_until 10 "a new active Pane" new_pane_active || fail "tmux did not make a new active Pane"
NEW=$(active_pane)
# The first key reaches the new Pane only after the app has moved to it.
wait_until 10 "the first key in the new Pane" pane_has "$NEW" "${MARKER:0:1}" \
  || fail "the key typed before the paint did not reach the new Pane $NEW: $(pane_text "$NEW" | grep -v '^$' | tail -3)"
# The keyboard drops and rises again when the new Pane's view comes. A key
# pressed in that gap is lost to the test.
agent-device wait stable 500 8000 >/dev/null 2>&1
keyboard_up || fail "the keyboard is not up on the new Pane after it painted"
echo "     the keyboard is up and $NEW is the active Pane"

echo "2/3  the keys typed meanwhile run in the new Pane and not in the old one"
press_at "${MARKER:1:1}"
press_at "${MARKER:2:1}"
press_at return
wait_until 10 "the marker in the new Pane" pane_has "$NEW" "$MARKER" \
  || fail "the marker never reached the new Pane $NEW: $(pane_text "$NEW" | grep -v '^$' | tail -3)"
pane_text "$OLD" | grep -qE "q|z|x" && fail "a key reached the old Pane $OLD: $(pane_text "$OLD" | tail -3)"
echo "     $MARKER ran in $NEW, and $OLD shows none of its keys"

echo "3/3  with the keyboard down, a Pane swipe leaves it down"
agent-device press 'label="Keyboard"' >/dev/null 2>&1
wait_until 5 "the keyboard to go down" keyboard_down || fail "the Keyboard button did not dismiss the keyboard"
agent-device gesture pan 320 400 -220 0 300 >/dev/null 2>&1
wait_until 10 "the old Pane to be active" active_is "$OLD" || fail "the swipe did not go to the other Pane"
# absence: the keyboard that a Pane swipe must not raise
sleep 2
keyboard_up && fail "a Pane swipe raised the keyboard that the user had dismissed"
echo "     the swipe moved to $OLD and the keyboard stayed down"

echo "4/4  on a slow link, the header says that the Pane splits until tmux has made it"
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
MUXIFY_E2E_SLOW_LINK_SECONDS=0 slow_link
attach
# The Header takes a press once the push onto the Terminal Screen has ended.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Options"' >/dev/null 2>&1
agent-device wait 'label="Split Pane"' 8000 >/dev/null 2>&1 || fail "no Split Pane in Options"
agent-device press 'label="Split Pane"' >/dev/null 2>&1
agent-device wait 'label="Split ↓"' 8000 >/dev/null 2>&1 || fail "no Split ↓ in Split Pane"
slow_each
agent-device press 'label="Split ↓"' >/dev/null 2>&1
# The header's button groups its lines for VoiceOver, so the line is found by its id.
agent-device wait 'id="header-doing"' 3000 >/dev/null 2>&1 || fail "the header did not say that the Pane splits"
agent-device wait absent 'id="header-doing"' 30000 >/dev/null 2>&1 || fail "the header still says that the Pane splits"
fast_each
echo "     the header said Splitting the Pane until tmux made the Pane"
agent-device close >/dev/null 2>&1
echo "PASS"
