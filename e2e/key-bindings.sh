#!/bin/bash
# e2e: seam:key-bindings
# e2e proves: `src/tmux/key-bindings.ts` `src/tmux/tmux-screen.ts` `src/tmux/screen-keeper.ts` `src/tmux/cursor-row.ts` `src/tmux/ssh-transport.ts` `src/tmux/copied-text.ts` `modules/pane-core/ios/BindingStream.swift` `modules/pane-core/ios/PaneCoreModule.swift` `src/settings/settings.ts`
#
# The toggle "tmux key bindings": the keys that the Host's tmux binds run
# their tmux command (ADR 0116), and a Temporary Client shows what tmux draws
# for them (ADR 0117).
#
# What this proves, against the sandbox's Session 0, with the software keyboard:
#
#   1  with the toggle off, ctrl b and c go to the program and make no Window
#   2  with the toggle on, set in Settings, they make a Window, and a key
#      typed next goes to its Pane and not to the old one
#   3  a binding that starts copy mode shows it over the Pane, and q goes back
#      to the program, which gets the next key
#   4  a prompt and a list show too, get the keys, and go
#   5  the text that a key of copy mode copies is on the clipboard of the device
#
# e2e/control-mode.test.ts proves the text of each screen, the other bindings and
# a break of the link. The Surface renders with Metal, so the checks read tmux on
# the Host, and the view of the Temporary Client in the accessibility tree.
#
# Requires a booted simulator with a software keyboard.
#   MUXIFY_E2E_DEVICE=<simulator UDID> bash e2e/key-bindings.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
SESSION=0
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")

fail() { echo "FAIL: $1"; exit 1; }

active_pane() { tmux display-message -p -t "$SESSION:" '#{pane_id}'; }
windows() { tmux list-windows -t "$SESSION:" | wc -l | tr -d ' '; }
pane_has() { tmux capture-pane -p -t "$1" | grep -qF -- "$2"; }
pane_mode_is() { [ "$(tmux display-message -p -t "$1" '#{pane_mode}')" = "$2" ]; }
overlay_shown() { agent-device wait 'id="tmux-overlay"' 8000 "${device[@]}" >/dev/null 2>&1; }
overlay_gone() { agent-device wait absent 'id="tmux-overlay"' 8000 "${device[@]}" >/dev/null 2>&1; }
answered() { [ "$(tmux show-options -gqv @answer)" = v ]; }
copied() { [ "$(xcrun simctl pbpaste "$DEVICE")" = "$1" ]; }
new_pane_active() { [ "$(active_pane)" != "$OLD" ]; }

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
press_at() {
  local x y w h
  read -r x y w h <<<"$(frame_of "$1")"
  [ -n "${x:-}" ] || fail "no $1 on screen"
  agent-device press "$((x + w / 2))" "$((y + h / 2))" >/dev/null 2>&1
}
keyboard_up() { [ -n "$(frame_of return)" ]; }
raise_keyboard() {
  for _ in 1 2 3; do
    keyboard_up && return
    agent-device press 'label="Keyboard"' >/dev/null 2>&1
    wait_until 5 "the keyboard to rise" keyboard_up 2>/dev/null && return
  done
  fail "the Keyboard button did not raise the keyboard"
}
# The prefix of tmux: the ctrl key of the Key Row, then b.
press_prefix() { press_at Control; press_at b; }

# A scroll that comes while the app is busy moves nothing, so this is for a loop.
toggle_in_sight() {
  agent-device scroll down 0.5 --until 'role=switch label="tmux key bindings" hittable=true' --max-passes 8 --settle "${device[@]}" >/dev/null 2>&1
}
# The app's settings file says that the toggle is on.
toggle_on() {
  python3 -c 'import json, sys; sys.exit(json.load(open(sys.argv[1])).get("tmuxKeyBindings") is not True)' \
    "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json"
}

echo "1/5  with the toggle off, the prefix goes to the program"
# cat -v shows a control key as text.
tmux respawn-pane -k -t "$SESSION:" 'cat -v'
tmux set-option -g default-command 'cat -v'
tmux bind-key m copy-mode
tmux set-option -gw mode-keys vi
tmux bind-key -T copy-mode-vi v send-keys -X begin-selection
tmux bind-key -T copy-mode-vi y send-keys -X copy-pipe-and-cancel "cat >/dev/null"
tmux bind-key p command-prompt -p NAME "set-option -g @answer '%%'"
tmux bind-key l choose-tree -Zs
OLD=$(active_pane)
BEFORE=$(windows)
attach_session "$SESSION" "${device[@]}"
raise_keyboard
press_prefix
press_at c
wait_until 10 "the keys in the program" pane_has "$OLD" '^Bc' || fail "the program did not get the prefix: $(tmux capture-pane -p -t "$OLD" | grep -v '^$')"
[ "$(windows)" = "$BEFORE" ] || fail "the toggle is off, and tmux made a Window"

echo "2/5  with the toggle on, the prefix and c make a Window that gets the next key"
host_screen_open "${device[@]}"
agent-device press 'role=button label="Settings"' "${device[@]}" >/dev/null 2>&1
wait_until 30 "the toggle in sight" toggle_in_sight || fail "no toggle of tmux key bindings in sight"
# The row's own switch covers the words too, and a press on them changes nothing: the knob is at its right end.
KNOB=$(agent-device snapshot --json 2>/dev/null | python3 -c '
import json, sys
r = next(n["rect"] for n in json.load(sys.stdin)["data"]["nodes"] if n.get("label") == "tmux key bindings" and n.get("type") == "Switch")
print(int(r["x"] + r["width"] - 40), int(r["y"] + r["height"] / 2))') || fail "no toggle of tmux key bindings in Settings"
agent-device press $KNOB "${device[@]}" >/dev/null
wait_until 5 "the toggle in the settings file" toggle_on || fail "the toggle in Settings did not turn on"
attach_session "$SESSION" "${device[@]}"
raise_keyboard
press_prefix
press_at c
press_at w
wait_until 10 "a new active Pane" new_pane_active || fail "tmux made no Window"
NEW=$(active_pane)
wait_until 10 "the next key in the new Pane" pane_has "$NEW" w || fail "the key after the binding did not reach the new Pane"
pane_has "$OLD" w && fail "the key after the binding went to the old Pane"

echo "3/5  copy mode shows over the Pane, and q leaves it"
raise_keyboard
press_prefix
press_at m
wait_until 10 "copy mode" pane_mode_is "$NEW" copy-mode || fail "the binding did not start copy mode"
overlay_shown || fail "the app does not show copy mode"
press_at q
wait_until 10 "the program again" pane_mode_is "$NEW" '' || fail "q did not leave copy mode"
overlay_gone || fail "the app still shows copy mode after q"
press_at z
wait_until 10 "a key in the program" pane_has "$NEW" z || fail "the program did not get the key after copy mode"

echo "4/5  a prompt and a list show, get the keys and go"
press_prefix
press_at p
overlay_shown || fail "the app does not show the prompt"
press_at v
press_at return
wait_until 10 "the answer in tmux" answered || fail "the prompt did not get its keys"
overlay_gone || fail "the app still shows the prompt"
press_prefix
press_at l
overlay_shown || fail "the app does not show the list"
press_at q
overlay_gone || fail "the app still shows the list"
press_at x
wait_until 10 "a key in the program" pane_has "$NEW" x || fail "the program did not get the key after the list"

echo "5/5  y in copy mode copies to the clipboard of the device"
pane_has "$NEW" wzx || fail "the Pane does not show the keys of the steps before"
printf old | xcrun simctl pbcopy "$DEVICE"
press_prefix
press_at m
overlay_shown || fail "the app does not show copy mode"
# From the cursor after "wzx": h is on x, and v h selects "zx".
for key in h v h y; do press_at "$key"; done
overlay_gone || fail "the app still shows copy mode after y"
wait_until 10 "the text on the clipboard" copied zx || fail "the clipboard has '$(xcrun simctl pbpaste "$DEVICE")', not 'zx'"

agent-device close >/dev/null 2>&1
echo "PASS"
