#!/bin/bash
# e2e: gesture:key-row
#
# The Terminal Screen's Key Row: the pairs, the sticky modifiers, the arrows
# and ⌘: Copy Pane text and Clear Pane as Keyboard Shortcuts, and Paste.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a tap on a pair key types its main symbol
#   2  a touch dragged down types the alternate symbol, and a sideways drag
#      scrolls the pairs and types nothing
#   3  ⌃ and then c on the system keyboard interrupts the program
#   4  ⌥ and then b reaches the Pane as Meta-b, and ⌥ and then ~ as Meta-tilde
#   5  the arrow key: a drag up is Up once and recalls the last command, an
#      armed ⌃ goes with the first arrow only, and a hold repeats the arrow
#   6  ⌘ and then c puts the Pane's text on the clipboard
#   7  ⌘ and then v pastes the clipboard and runs nothing, two lines too. For
#      a program that runs each line of a paste, the phone asks first
#   8  ⌘ and then k leaves the prompt and no Scrollback
#   9  ⌘ and ⌥ edit the line as they do on a hardware keyboard: ⌘ and delete
#      removes the line, ⌘ and an arrow goes to its start or end, ⌥ and an
#      arrow goes one word, and ⌥ and delete removes one word
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Host instead: the Pane with
# `capture-pane`, and the clipboard for the copy.
#
# Letters go in on the software keyboard, key by key at its frame, because a
# sticky modifier is spent on what the keyboard types. See `key_at` in
# e2e/regressions.sh for why `agent-device type` is not used.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/key-row.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SESSION=0
PANE="$SESSION:0.0"
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

# The Pane's lines, without the empty ones under the prompt.
pane() { on_host "tmux capture-pane -p $1 -t '$PANE'" | grep -v '^[[:space:]]*$'; }
typed_line() { pane "" | tail -1; }
# The prompt holds exactly this typed text, or the Pane has this whole line.
on_prompt() { [ "$(typed_line)" = "\$ $1" ]; }
in_pane() { pane "" | grep -q "^$1\$"; }
# A prompt with nothing typed on it, and a Pane with nothing else in it.
fresh_prompt() {
  on_host "tmux send-keys -t '$PANE' C-c; tmux send-keys -t '$PANE' C-u; tmux send-keys -t '$PANE' 'clear' Enter"
  sleep 1
}

# The frame of a button, as `x y width height`, or nothing when it is not on screen.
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

# Presses the middle of a button or of one of the software keyboard's keys.
press_at() {
  local x y w h
  read -r x y w h <<<"$(frame_of "$1")"
  [ -n "${x:-}" ] || fail "no $1 on screen"
  agent-device press "$((x + w / 2))" "$((y + h / 2))" >/dev/null 2>&1
}

# Sets the app's "Paste from Other Apps" to Allow. ⌘v from the Key Row reads
# the clipboard from code, which iOS lets through only after its Allow Paste
# prompt, and the simulator cannot show that prompt: SpringBoard refuses
# `pasted` the alert, so the read fails and the setting drops to Ask. A
# phone shows the prompt. The setting is the simulator's TCC record.
allow_paste() {
  local udid=${MUXIFY_E2E_DEVICE:-$(xcrun simctl list devices booted -j | python3 -c '
import json, sys
print(next(d["udid"] for ds in json.load(sys.stdin)["devices"].values() for d in ds if d["state"] == "Booted"))')}
  sqlite3 "$HOME/Library/Developer/CoreSimulator/Devices/$udid/data/Library/TCC/TCC.db" \
    "INSERT OR REPLACE INTO access (service, client, client_type, auth_value, auth_reason, auth_version, indirect_object_identifier_type, flags)
     VALUES ('kTCCServicePasteboard', '$APP', 0, 2, 2, 2, 0, 0);"
}

# A sticky modifier from the Key Row, then one letter on the software keyboard.
chord() {
  agent-device press "label=\"$1\"" >/dev/null 2>&1
  sleep 0.5
  press_at "$2"
}

# Drags from the middle of the arrow key: `stick <dx> <dy> <milliseconds>`.
stick() {
  local x y w h
  read -r x y w h <<<"$(frame_of arrows)"
  [ -n "${x:-}" ] || fail "no arrow key on screen"
  agent-device gesture pan "$((x + w / 2))" "$((y + h / 2))" "$1" "$2" "$3" >/dev/null 2>&1
}

keyboard_up() { [ -n "$(frame_of return)" ]; }

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
  agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
    || fail "the header never showed a program, so the Attach never connected"
  # The debug build's warning toast covers the Key Row, and a press on the
  # Keyboard button then lands on the toast.
  agent-device react-native dismiss-overlay >/dev/null 2>&1
}

echo "0/9  a Session with one Window, the Pane at a prompt, the keyboard up"
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true"
fresh_prompt
attach
for _ in 1 2 3; do
  keyboard_up && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  sleep 3
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"

echo "1/9  a tap on a pair types its main symbol"
agent-device press 'label="minus underscore"' >/dev/null 2>&1
sleep 1
[ "$(typed_line)" = '$ -' ] || fail "a tap on - _ typed: $(typed_line)"
echo "     - is on the prompt"

echo "2/9  a drag down types the alternate symbol, and a sideways drag scrolls"
read -r X Y W H <<<"$(frame_of 'minus underscore')"
[ -n "${X:-}" ] || fail "no - _ pair on screen"
agent-device gesture pan "$((X + W / 2))" "$((Y + H / 2))" 0 30 600 >/dev/null 2>&1
sleep 1
[ "$(typed_line)" = '$ -_' ] || fail "a drag down on - _ typed: $(typed_line)"
echo "     _ follows it"
agent-device gesture pan "$((X + W / 2))" "$((Y + H / 2))" -120 0 400 >/dev/null 2>&1
sleep 2
# The pairs snap, so the pair that was past the edge is now whole and on screen.
read -r _ _ SHOWN _ <<<"$(frame_of 'tilde quote')"
[ "${SHOWN:-0}" -gt 20 ] || fail "a sideways drag on the pairs did not scroll them"
[ "$(typed_line)" = '$ -_' ] || fail "a sideways drag on the pairs typed: $(typed_line)"
echo "     the pairs scrolled, and nothing was typed"

echo "3/9  ⌃ then c interrupts the program"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'sleep 30' Enter"
sleep 1
chord control c
sleep 2
[ "$(on_host "tmux display-message -p -t '$PANE' '#{pane_current_command}'")" = bash ] \
  || fail "⌃c did not interrupt sleep"
[ "$(typed_line)" = '$' ] || fail "no new prompt after ⌃c: $(typed_line)"
echo "     sleep is gone, and the prompt is back"

echo "4/9  ⌥ then b reaches the Pane as Meta-b"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
sleep 1
chord option b
sleep 2
typed_line | grep -qi '^\^\[b$' || fail "⌥b reached cat as: $(typed_line)"
echo "     cat -v read $(typed_line)"
# A symbol that needs shift on a hardware keyboard is one key on the Key Row.
agent-device press 'label="option"' >/dev/null 2>&1
sleep 0.5
agent-device press 'label="tilde quote"' >/dev/null 2>&1
sleep 2
[ "$(typed_line)" = '^[b^[~' ] || fail "⌥b and ⌥~ reached cat as: $(typed_line)"
echo "     and ⌥ then ~ is Meta-tilde: cat -v read $(typed_line)"

echo "5/9  the arrow key sends the arrow it is dragged towards"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'true key-row-recall' Enter; tmux send-keys -t '$PANE' 'clear' Enter"
sleep 1
# Lifted before the arrow repeats, so each drag is one Up.
stick 0 -30 250
sleep 1
stick 0 -30 250
sleep 1
[ "$(typed_line)" = '$ true key-row-recall' ] || fail "two drags up put this on the prompt: $(typed_line)"
echo "     two drags up recalled the command before clear"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
sleep 1
agent-device press 'label="control"' >/dev/null 2>&1
sleep 0.5
stick 0 -30 250
sleep 1
stick 0 -30 250
sleep 1
[ "$(typed_line)" = '^[[1;5A^[[A' ] || fail "⌃ and two drags up reached cat as: $(typed_line)"
echo "     ⌃ went with the first Up only: cat -v read $(typed_line)"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
sleep 1
stick -30 0 1500
sleep 1
LEFTS=$(typed_line | grep -o '\^\[\[D' | wc -l | tr -d ' ')
[ "$LEFTS" -ge 3 ] || fail "a held drag left sent $LEFTS arrows: $(typed_line)"
[ "$(typed_line | tr -d '^[D')" = '' ] || fail "a held drag left sent more than Left: $(typed_line)"
echo "     a held drag left repeated Left $LEFTS times"

echo "6/9  ⌘ then c copies the Pane's text"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'echo key-row-copy' Enter"
sleep 1
chord command c
agent-device wait 'label="OK"' 8000 >/dev/null 2>&1 || fail "⌘c showed no alert"
agent-device press 'label="OK"' >/dev/null 2>&1
sleep 1
xcrun simctl pbpaste "${MUXIFY_E2E_DEVICE:-booted}" | grep -q '^key-row-copy$' || fail "the clipboard does not hold the Pane's text"
echo "     the Pane's text is on the clipboard"

echo "7/9  ⌘ then v pastes the clipboard and runs nothing"
fresh_prompt
allow_paste || fail "could not allow the app to paste"
agent-device clipboard write 'echo key-row-paste' >/dev/null 2>&1
chord command v
wait_until 5 "the pasted text on the prompt" on_prompt 'echo key-row-paste'
[ "$(typed_line)" = '$ echo key-row-paste' ] || fail "⌘v left this on the prompt: $(typed_line)"
pane "" | grep -q '^key-row-paste$' && fail "⌘v ran what it pasted"
echo "     the text is on the prompt, and it did not run"
fresh_prompt
agent-device clipboard write "$(printf 'echo key-row-one\necho key-row-two')" >/dev/null 2>&1
chord command v
wait_until 5 "the second pasted line" in_pane 'echo key-row-two'
[ "$(pane "")" = "$(printf '$ echo key-row-one\necho key-row-two')" ] \
  || fail "⌘v of two lines left this in the Pane: $(pane "")"
echo "     two lines are on the prompt, and neither ran"
# A bash that takes a paste as typing: each line break is an Enter.
fresh_prompt
on_host "tmux send-keys -t '$PANE' \"bind 'set enable-bracketed-paste off'\" Enter; tmux send-keys -t '$PANE' 'clear' Enter"
sleep 1
chord command v
agent-device wait 'label="Paste more than one line?"' 8000 >/dev/null 2>&1 \
  || fail "⌘v of two lines did not ask before a program that runs each line"
agent-device press 'label="Cancel"' >/dev/null 2>&1
sleep 2
[ "$(pane "")" = '$' ] || fail "a cancelled ⌘v left this in the Pane: $(pane "")"
on_host "tmux send-keys -t '$PANE' \"bind 'set enable-bracketed-paste on'\" Enter"
echo "     with bracketed paste off the phone asked, and Cancel pasted nothing"

echo "8/9  ⌘ then k leaves the prompt and no Scrollback"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'seq 1 200' Enter"
sleep 1
[ "$(pane '-S -' | wc -l | tr -d ' ')" -gt 200 ] || fail "the Pane has no Scrollback to clear"
chord command k
sleep 3
[ "$(pane '-S -')" = '$' ] || fail "after ⌘k the Pane and its Scrollback hold: $(pane '-S -' | head -5)"
echo "     the prompt, and nothing above it"

echo "9/9  ⌘ and ⌥ edit the line as they do on a hardware keyboard"
fresh_prompt
on_host "tmux send-keys -t '$PANE' -l 'echo one two'"
sleep 1
chord option delete
sleep 2
[ "$(typed_line)" = '$ echo one' ] || fail "⌥ and delete left: $(typed_line)"
echo "     ⌥ and delete removed one word"
chord command delete
sleep 2
[ "$(typed_line)" = '$' ] || fail "⌘ and delete left: $(typed_line)"
echo "     ⌘ and delete removed the line"
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
sleep 1
for modifier in command option; do
  for way in "-30 0" "30 0"; do
    agent-device press "label=\"$modifier\"" >/dev/null 2>&1
    sleep 0.5
    # shellcheck disable=SC2086
    stick $way 250
    sleep 1
  done
done
[ "$(typed_line)" = '^A^E^[b^[f' ] || fail "⌘←, ⌘→, ⌥← and ⌥→ reached cat as: $(typed_line)"
echo "     ⌘←, ⌘→, ⌥← and ⌥→ reached cat -v as $(typed_line)"

agent-device close >/dev/null 2>&1
fresh_prompt
echo
echo "PASS: a pair types its main symbol on a tap and its alternate one on a drag"
echo "      down, the pairs scroll sideways, ⌃ and ⌥ apply to the next key of"
echo "      the system keyboard, the arrow key sends the arrow it is dragged"
echo "      towards and repeats it while held, ⌘ c, v and k copy, paste"
echo "      without running, one line or two, and clear, and ⌘ and ⌥ edit the"
echo "      line with delete and the arrows."
