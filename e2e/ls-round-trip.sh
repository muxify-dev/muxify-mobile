#!/bin/bash
# e2e: journey:open-session
# e2e proves: `src/app/index.tsx` `src/app/terminal.tsx` `src/components/connection-screen.tsx` `src/lib/terminal-input.ts` `src/outbox/key-lane.ts` `src/outbox/entry.ts` `src/outbox/outbox.ts` `e2e/run.sh` `e2e/sandbox.sh` `e2e/wait.sh` `e2e/seed-dev-host.sh` `e2e/lib/app-identity.sh` `e2e/lib/attach.sh` `src/components/row-press.ts` `modules/row-press/ios/RowPressModule.swift` `src/tmux/native-control.ts` `modules/pane-core/expo-module.config.json` `modules/pane-core/ios/*` `src/tmux/ssh-connection.ts` `src/ssh/link-faults/*`
#
# The user opens a Host and Session 0, types `ls` and Enter, goes back and
# opens the Session again (tickets 03, 04 and 05):
#
#   type "ls" and press Enter on the device -> SSH -> tmux -> bash -> bytes
#   back -> rendered
#
# The header's program line (`pane-command`) renders only once the Attach is
# connected on a settled grid and has read the Topology, so its presence says
# that the Surface laid out and the Connection is attached. The Session name
# beside it says which Session.
#
# The Surface renders with Metal, so tmux's output never reaches the
# accessibility tree and no selector can assert on it. Reading the Pane from
# tmux is the only way to check what was actually drawn.
#
# Enter is pressed on the device, like everything else here. That was not
# always possible: every keystroke arrives from iOS as a bracketed paste, Enter
# included, so the shell inserted a newline and ran nothing. See toShellInput.
#
# Requires a configured .env.local and a booted simulator running the app.
# Usage:  bash e2e/ls-round-trip.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
DIR=muxify-e2e
MARKER=PROOF_ls_WORKS.txt

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

# The Pane's text, with wrapped rows joined.
pane() { on_host "tmux capture-pane -t 0 -p -J"; }
# The shell is in $DIR, and `clear` left only its prompt.
seeded() {
  [ "$(on_host "tmux display-message -p -t 0 '#{pane_current_path}'")" = "$MUXIFY_E2E_ROOT/$DIR" ] \
    && [ "$(on_host "tmux capture-pane -t 0 -p" | sed '/^$/d')" = '$' ]
}
letter_keys() { agent-device snapshot -i 2>/dev/null | grep -cE '\[key\] "[a-z]"'; }
keyboard_up() { [ "$(letter_keys)" -ge 20 ]; }
keyboard_down() { [ "$(letter_keys)" -eq 0 ]; }
# Wrap-tolerant on purpose: see step 4.
typed_ls() { pane | tr -d '\n' | grep -q '\$ ls'; }
# The output of ls, and the prompt again after it.
ran_ls() { local text; text=$(pane); grep -q "$MARKER" <<<"$text" && grep -qE '\$ *$' <<<"$text"; }

echo "1/6  seeding the Session with a directory containing only $MARKER"
on_host "mkdir -p '$MUXIFY_E2E_ROOT/$DIR'; touch '$MUXIFY_E2E_ROOT/$DIR/$MARKER'; \
    tmux send-keys -t 0 C-c; tmux send-keys -t 0 'cd \"$MUXIFY_E2E_ROOT/$DIR\"; clear' Enter" \
  || fail "could not reach the dev Host"
wait_until 10 "the shell in $DIR on a clear screen" seeded || fail "the Session did not go to $DIR"

echo "2/6  opening the Host and Session 0, with nothing over the Pane"
agent-device close >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1 || fail "could not open the app"
agent-device wait 'label="Home view"' 25000 >/dev/null 2>&1 || fail "Home did not open: no Home view control"
agent-device wait 'label="Sessions"' 15000 >/dev/null 2>&1 || fail "Home has no Sessions view to press"
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Sessions"' >/dev/null 2>&1  # Home opens on the Board, with no Session row
agent-device wait 'label="Session 0"' 15000 >/dev/null 2>&1
agent-device press 'role=button label="Session 0"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
  || fail "never reached Connected"
agent-device is text 'id="attached-session"' "0" >/dev/null 2>&1 \
  || fail "the header does not show Session 0"
# The Connection Screen covers the Surface until keys reach the Pane. Under it,
# the ruler at opacity 0 still measured the grid that the Attach waited for.
agent-device wait absent 'id="connection-screen"' 5000 >/dev/null 2>&1 \
  || fail "the Connection Screen still covers the Pane"
agent-device wait absent 'id="cover-dimmed"' 5000 >/dev/null 2>&1 \
  || fail "the Pane is still dimmed"
agent-device wait absent 'id="notice-dimmed"' 5000 >/dev/null 2>&1 \
  || fail "the Pane is still dimmed by a Screen Notice"

echo "3/6  raising the keyboard from the Key Row"
agent-device wait 'label="Keyboard" role=button' 10000 >/dev/null 2>&1
KB=$(agent-device snapshot -i 2>/dev/null | grep -E '^@e[0-9]+ \[button\] "Keyboard"' | head -1 | awk '{print $1}')
[ -n "$KB" ] || fail "no Keyboard button in the Key Row"
agent-device press "$KB" >/dev/null 2>&1
wait_until 10 "the software keyboard's letter keys" keyboard_up
LETTERS=$(letter_keys)
[ "$LETTERS" -ge 20 ] || fail "software keyboard did not appear (letter keys=$LETTERS). \
Run it through e2e/sandbox.sh, which keeps iOS from minimizing the keyboard."

echo "4/6  typing 'ls' on the device"
agent-device type "ls" >/dev/null 2>&1
wait_until 10 "ls on the shell's input line" typed_ls
# Wrap-tolerant on purpose. This used to require `$ ls` at the end of a line,
# which assumed the prompt and the command shared a rendered row — and they do
# not: the prompt is `evgeny@ubuntu:~/muxify-e2e$ `, 28 columns, in a Pane 27
# wide, so it wraps and the `ls` lands at the start of the next row. The check
# then failed while saying the characters never arrived, which was false and
# sent more than one reader hunting for an input bug that was not there.
# (Verified against the pre-control-mode commit: it failed there too.)
#
# What is actually being asserted is that the shell has `ls` on its input line,
# so the rows are joined before looking.
typed_ls \
  || fail "characters typed on the device did not reach the remote shell"

echo "5/6  submitting on the device, then checking what the Session rendered"
agent-device type "
" >/dev/null 2>&1
wait_until 10 "the output of ls and a prompt after it" ran_ls
PANE=$(pane)

echo "$PANE" | grep -q "$MARKER" || fail "command produced no output in the Session"
echo "$PANE" | grep -qE '\$ *$' || fail "shell did not return to a prompt"

echo "$PANE" | grep -n . | head -4

echo "6/6  the keyboard goes down, Back, and Session 0 opens again on the same Attach"
# iOS takes the keyboard down for 2 to 3 s after agent-device types. A press in that time aims at the button's place at
# the bottom of the screen, and lands on the keyboard that has come back.
wait_until 10 "the software keyboard after the typing" keyboard_up || fail "the keyboard did not come back after the typing"
agent-device wait stable 500 10000 >/dev/null 2>&1
# By its label: the snapshot's ref of the button can change with the keyboard up.
agent-device press 'label="Keyboard"' >/dev/null 2>&1
wait_until 10 "the software keyboard to go down" keyboard_down \
  || fail "the Keyboard button did not put the keyboard down"
# Back takes once the screen stands still after the keyboard.
agent-device wait stable 500 10000 >/dev/null 2>&1
agent-device press 'id="BackButton"' >/dev/null 2>&1
agent-device wait 'label="Home view"' 8000 >/dev/null 2>&1 || fail "Back did not come to Home"
# Home is in the tree under the Terminal Screen too: wait until the pop has ended.
agent-device wait stable 500 10000 >/dev/null 2>&1
agent-device press 'role=button label="Session 0"' >/dev/null 2>&1
# Three seconds: the Attach is held, so the Session opens with no new Connection.
agent-device wait 'id="pane-command"' 3000 >/dev/null 2>&1 \
  || fail "Session 0 did not open again on the Attach that Back kept"
agent-device is text 'id="attached-session"' "0" >/dev/null 2>&1 \
  || fail "the header does not show Session 0 after it opened again"
agent-device wait stable 500 10000 >/dev/null 2>&1
agent-device press 'id="BackButton"' >/dev/null 2>&1
agent-device wait 'label="Home view"' 8000 >/dev/null 2>&1 || fail "Back did not come to Home again"
agent-device close >/dev/null 2>&1

echo
echo "PASS: opened Session 0, typed on the device, executed on the Host, rendered"
echo "      back in the Surface, and opened the Session again after Back."
