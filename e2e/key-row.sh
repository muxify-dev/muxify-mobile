#!/bin/bash
# e2e: gesture:key-row
# e2e proves: `src/components/key-row.tsx` `src/constants/row-keys.ts` `src/lib/modifier-keys.ts` `src/lib/arrow-stick.ts` `src/lib/terminal-input.ts` `src/tmux/key-press.ts`
#
# The Terminal Screen's Key Row: the pairs, the arrow key, and a modifier
# armed for the next key, with ⌘ for Paste.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a tap on a pair key types its main symbol
#   2  a touch dragged down types the alternate symbol, and a sideways drag
#      scrolls the pairs and types nothing
#   3  the arrow key: a drag up is Up once and recalls the last command, an
#      armed ⌃ goes with the first arrow only, and a hold repeats the arrow
#   4  a modifier armed on the Key Row goes with the next key as a hardware
#      keyboard sends it, from the system keyboard, a pair or the arrow key:
#      ⌥ and delete removes one word and ⌘ and delete the line, ⌥b and ⌥ with
#      the ~ pair reach the Pane as Meta-b and Meta-tilde, ⌥ and an arrow go
#      one word, and ⌃ and then c interrupts the program
#   5  ⌘ and then v pastes the clipboard and runs nothing
#
# The chords of ⌘ and k (Clear Pane) and of ⌘ and an arrow (the line's start
# or end) go through the module that a hardware keyboard's do, which
# e2e/command-keys.sh runs, and src/lib/modifier-keys.test.ts proves that the
# Key Row makes the same chord.
#
# Not here: Copy Pane text is e2e/header.sh, and its ⌘C is in
# src/keyboard/keyboard-shortcuts.test.ts. A paste of two lines, and the
# question before a program that runs each line, are e2e/selection.sh and
# src/tmux/attach.test.ts.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Pane on the Host instead, with
# `capture-pane`.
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
. "$(dirname "$0")/lib/attach.sh"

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
# The line being typed on is exactly this, prompt included.
typed_is() { [ "$(typed_line)" = "$1" ]; }
# The program in the Pane's foreground.
runs() { [ "$(on_host "tmux display-message -p -t '$PANE' '#{pane_current_command}'")" = "$1" ]; }
# The Pane holds the prompt and nothing else, and the shell is back at it.
bare_prompt() { [ "$(pane "")" = '$' ] && runs bash; }
# A prompt with nothing typed on it, and a Pane with nothing else in it.
fresh_prompt() {
  on_host "tmux send-keys -t '$PANE' C-c; tmux send-keys -t '$PANE' C-u; tmux send-keys -t '$PANE' 'clear' Enter"
  wait_until 5 "a bare prompt" bare_prompt || fail "the Pane did not come back to a bare prompt: $(pane "")"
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

# Arms a sticky modifier of the Key Row. The next key reads what the last
# render armed, so this waits for the key to show as held.
arm() {
  agent-device press "label=\"$1\"" >/dev/null 2>&1
  agent-device wait "label=\"$1\" selected=true" 5000 >/dev/null 2>&1 || fail "$1 did not show as armed"
}

# A sticky modifier from the Key Row, then one letter on the software keyboard.
chord() {
  arm "$1"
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
keyboard_down() { ! keyboard_up; }
# The open first moves the keyboard by a read that can be stale. The simulator
# says that a hardware keyboard is connected, so the app focuses the Pane for
# it; the full keyboard that rises proves the read stale, the Key Row shows,
# and the keyboard goes down again (ADR 0043). A check of the keyboard in
# that moment sees one that is about to go. attach_session returns once the
# open has settled by the app's Log. The Key Row shows and the keyboard is
# down once it has.
key_row_settled() { [ -n "$(frame_of Keyboard)" ] && keyboard_down; }

echo "0/5  a Session with one Window, the Pane at a prompt, the keyboard up"
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true"
fresh_prompt
attach_session "$SESSION" "${device[@]}"
wait_until 10 "the Key Row up and the keyboard down" key_row_settled || fail "no Key Row, or the keyboard stayed up after the open"
for _ in 1 2 3; do
  keyboard_up && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 5 "the keyboard to rise" keyboard_up 2>/dev/null && break
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"

echo "1/5  a tap on a pair types its main symbol"
agent-device press 'label="minus underscore"' >/dev/null 2>&1
wait_until 5 "- on the prompt" on_prompt -
[ "$(typed_line)" = '$ -' ] || fail "a tap on - _ typed: $(typed_line)"
echo "     - is on the prompt"

echo "2/5  a drag down types the alternate symbol, and a sideways drag scrolls"
read -r X Y W H <<<"$(frame_of 'minus underscore')"
[ -n "${X:-}" ] || fail "no - _ pair on screen"
agent-device gesture pan "$((X + W / 2))" "$((Y + H / 2))" 0 30 600 >/dev/null 2>&1
wait_until 5 "_ after - on the prompt" on_prompt -_
[ "$(typed_line)" = '$ -_' ] || fail "a drag down on - _ typed: $(typed_line)"
echo "     _ follows it"
agent-device gesture pan "$((X + W / 2))" "$((Y + H / 2))" -120 0 400 >/dev/null 2>&1
# The first pair left its place. How many pairs the drag moves depends on the
# speed at its end, which agent-device's pan does not hold under load: a fast
# end snaps a page further, and the pair that was past the edge goes by too.
pairs_scrolled() {
  local now later
  read -r now _ <<<"$(frame_of 'minus underscore')"
  [ -n "${now:-}" ] && { [ "$now" -lt "$((X - 20))" ]; return; }
  # Gone past the edge: only a snapshot that shows a later pair says so.
  for later in 'tilde quote' 'left bracket right bracket' 'left brace right brace'; do
    [ -n "$(frame_of "$later")" ] && return 0
  done
  return 1
}
wait_until 5 "the pairs to scroll" pairs_scrolled || fail "a sideways drag on the pairs did not scroll them"
[ "$(typed_line)" = '$ -_' ] || fail "a sideways drag on the pairs typed: $(typed_line)"
echo "     the pairs scrolled, and nothing was typed"
# Step 4 presses tilde quote, which the drag above can take past the edge.
# A drag back towards the start stops at the start, whatever its speed.
pairs_home() {
  local now
  read -r now _ <<<"$(frame_of 'minus underscore')"
  [ -n "${now:-}" ] && [ "$now" -ge "$((X - 5))" ]
}
for _ in 1 2 3; do
  pairs_home && break
  agent-device gesture pan "$((X + W / 2))" "$((Y + H / 2))" 240 0 400 >/dev/null 2>&1
  wait_until 3 "the pairs back at the start" pairs_home && break
done
pairs_home || fail "drags back did not return the pairs to the start"
[ "$(typed_line)" = '$ -_' ] || fail "a drag back on the pairs typed: $(typed_line)"

echo "3/5  the arrow key sends the arrow it is dragged towards"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'true key-row-recall' Enter; tmux send-keys -t '$PANE' 'clear' Enter"
wait_until 5 "a bare prompt after clear" bare_prompt
# Lifted before the arrow repeats, so each drag is one Up.
stick 0 -30 250
wait_until 5 "one Up to recall clear" on_prompt clear
stick 0 -30 250
wait_until 5 "a second Up to recall the command before clear" on_prompt 'true key-row-recall'
[ "$(typed_line)" = '$ true key-row-recall' ] || fail "two drags up put this on the prompt: $(typed_line)"
echo "     two drags up recalled the command before clear"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start"
arm control
stick 0 -30 250
wait_until 5 "⌃Up in cat" typed_is '^[[1;5A'
stick 0 -30 250
wait_until 5 "a plain Up after ⌃Up in cat" typed_is '^[[1;5A^[[A'
[ "$(typed_line)" = '^[[1;5A^[[A' ] || fail "⌃ and two drags up reached cat as: $(typed_line)"
echo "     ⌃ went with the first Up only: cat -v read $(typed_line)"
fresh_prompt
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start"
stick -30 0 1500
three_lefts() { [ "$(typed_line | grep -o '\^\[\[D' | wc -l | tr -d ' ')" -ge 3 ]; }
wait_until 5 "three Lefts in cat" three_lefts
LEFTS=$(typed_line | grep -o '\^\[\[D' | wc -l | tr -d ' ')
[ "$LEFTS" -ge 3 ] || fail "a held drag left sent $LEFTS arrows: $(typed_line)"
[ "$(typed_line | tr -d '^[D')" = '' ] || fail "a held drag left sent more than Left: $(typed_line)"
echo "     a held drag left repeated Left $LEFTS times"

echo "4/5  a modifier armed on the Key Row goes with the next key"
fresh_prompt
on_host "tmux send-keys -t '$PANE' -l 'echo one two'"
wait_until 5 "the line on the prompt" on_prompt 'echo one two' || fail "the line never reached the prompt"
chord option delete
wait_until 5 "one word gone" on_prompt 'echo one' || fail "⌥ and delete left: $(typed_line)"
chord command delete
wait_until 5 "the line gone" typed_is '$' || fail "⌘ and delete left: $(typed_line)"
echo "     ⌥ and delete removed one word, and ⌘ and delete the line"
on_host "tmux send-keys -t '$PANE' 'cat -v' Enter"
wait_until 5 "cat to run in the Pane" runs cat || fail "cat -v did not start"
# Each row: the modifier, where the next key comes from, the key, and what cat -v shows for the two.
KEYS=(
  'option|keyboard|b|^[b'
  'option|pair|tilde quote|^[~'
  'option|arrow|-30|^[b'
  'option|arrow|30|^[f'
)
SENT=''
for row in "${KEYS[@]}"; do
  IFS='|' read -r modifier from key shown <<<"$row"
  arm "$modifier"
  case $from in
    keyboard) press_at "$key" ;;
    pair) agent-device press "label=\"$key\"" >/dev/null 2>&1 ;;
    arrow) stick "$key" 0 250 ;;
  esac
  SENT+=$shown
  wait_until 5 "$SENT in cat" typed_is "$SENT" || fail "$modifier and $from $key reached cat as: $(typed_line)"
done
echo "     cat -v read $(typed_line)"
chord control c
wait_until 5 "⌃c to interrupt cat" runs bash || fail "⌃c did not interrupt cat"
wait_until 5 "a new prompt after ⌃c" typed_is '$' || fail "no new prompt after ⌃c: $(typed_line)"
echo "     and ⌃ then c interrupted cat"

echo "5/5  ⌘ then v pastes the clipboard and runs nothing"
fresh_prompt
allow_paste || fail "could not allow the app to paste"
agent-device clipboard write 'echo key-row-paste' >/dev/null 2>&1
chord command v
wait_until 5 "the pasted text on the prompt" on_prompt 'echo key-row-paste'
[ "$(typed_line)" = '$ echo key-row-paste' ] || fail "⌘v left this on the prompt: $(typed_line)"
pane "" | grep -q '^key-row-paste$' && fail "⌘v ran what it pasted"
echo "     the text is on the prompt, and it did not run"

agent-device close >/dev/null 2>&1
fresh_prompt
echo
echo "PASS: a pair types its main symbol on a tap and its alternate one on a drag"
echo "      down, the pairs scroll sideways, the arrow key sends the arrow it is"
echo "      dragged towards and repeats it while held, ⌃, ⌥ and ⌘ go with the"
echo "      next key as a hardware keyboard sends it, and ⌘ v pastes without"
echo "      running."
