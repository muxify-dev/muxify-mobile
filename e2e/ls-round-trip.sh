#!/bin/bash
# e2e: journey:open-session
#
# Full input/output round trip through a real Session (tickets 04 and 05).
#
#   type "ls" and press Enter on the device -> SSH -> tmux -> bash -> bytes
#   back -> rendered
#
# Why this is a shell script rather than an .ad suite: the Surface renders with
# Metal, so tmux's output never reaches the accessibility tree and no selector
# can assert on it. Reading the pane over SSH is the only way to check what was
# actually drawn. The .ad suites cover everything that IS visible to selectors.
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
keyboard_up() { [ "$(agent-device snapshot -i 2>/dev/null | grep -cE '\[key\] "[a-z]"')" -ge 20 ]; }
# Wrap-tolerant on purpose: see step 4.
typed_ls() { pane | tr -d '\n' | grep -q '\$ ls'; }
# The output of ls, and the prompt again after it.
ran_ls() { local text; text=$(pane); grep -q "$MARKER" <<<"$text" && grep -qE '\$ *$' <<<"$text"; }

echo "1/5  seeding the Session with a directory containing only $MARKER"
on_host "mkdir -p '$MUXIFY_E2E_ROOT/$DIR'; touch '$MUXIFY_E2E_ROOT/$DIR/$MARKER'; \
    tmux send-keys -t 0 C-c; tmux send-keys -t 0 'cd \"$MUXIFY_E2E_ROOT/$DIR\"; clear' Enter" \
  || fail "could not reach the dev Host"
wait_until 10 "the shell in $DIR on a clear screen" seeded || fail "the Session did not go to $DIR"

echo "2/5  opening the app and attaching"
agent-device close >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1 || fail "could not open the app"
agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
agent-device wait 'label="Host Options"' 15000 >/dev/null 2>&1
agent-device wait stable 500 8000 >/dev/null 2>&1  # Home is under the Host Screen until the push settles
agent-device wait 'label="Session 0"' 15000 >/dev/null 2>&1
agent-device press 'label="Session 0"' >/dev/null 2>&1
agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
  || fail "never reached Connected"

echo "3/5  raising the keyboard from the Key Row"
# The debug build's warning toast covers the Key Row, and hides it from snapshot -i.
agent-device react-native dismiss-overlay >/dev/null 2>&1
KB=$(agent-device snapshot -i 2>/dev/null | grep -E '^@e[0-9]+ \[button\] "Keyboard"' | head -1 | awk '{print $1}')
[ -n "$KB" ] || fail "no Keyboard button in the Key Row"
agent-device press "$KB" >/dev/null 2>&1
wait_until 10 "the software keyboard's letter keys" keyboard_up
LETTERS=$(agent-device snapshot -i 2>/dev/null | grep -cE '\[key\] "[a-z]"')
[ "$LETTERS" -ge 20 ] || fail "software keyboard did not appear (letter keys=$LETTERS). \
Run it through e2e/sandbox.sh, which keeps iOS from minimizing the keyboard."

echo "4/5  typing 'ls' on the device"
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

echo "5/5  submitting on the device, then checking what the Session rendered"
agent-device type "
" >/dev/null 2>&1
wait_until 10 "the output of ls and a prompt after it" ran_ls
PANE=$(pane)

echo "$PANE" | grep -q "$MARKER" || fail "command produced no output in the Session"
echo "$PANE" | grep -qE '\$ *$' || fail "shell did not return to a prompt"

echo
echo "$PANE" | grep -n . | head -4
echo
echo "PASS: typed on the device, executed on the Host, rendered back in the Surface."
