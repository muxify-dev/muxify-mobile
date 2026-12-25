#!/bin/bash
# e2e: seam:ios-keyboard
# e2e proves: `src/keyboard/key-commands.tsx` `src/keyboard/keyboard-shortcuts.ts` `src/app/keyboard-shortcuts.tsx` `modules/key-commands/*` `e2e/command-keys/*` `e2e/lib/xcui.sh`
#
# A ⌘ chord from a hardware keyboard: a Keyboard Shortcut runs, and any
# other chord reaches ghostty.
#
#   MUXIFY_E2E_DEVICE=<simulator UDID> bash e2e/command-keys.sh
#
# The UI half is e2e/command-keys/CommandKeysTests.swift, run through
# e2e/lib/xcui.sh: XCUITest's `typeKey` is the only way to send a hardware key
# to the simulator. The test hands each tmux check to this
# script through files in $MUXIFY_KEYS_DIR, and this script answers "ok" or
# what it found instead.
#
# Covered: ⌘D splits once (twice would mean the chord ran twice), ⇧⌘] and
# ⇧⌘[ go to the next and previous Pane and come round, ⌘, opens Settings, ⌘[
# goes back from Settings and from the Terminal Screen, the chord the user
# recorded for Split right runs and ⌘D then reaches ghostty, ⌘K clears the
# Pane and its Scrollback, and ⌘←, a chord no Keyboard Shortcut claims,
# reaches ghostty's keybind for the line. The
# recorder gets ⌘, although ⌘, is Open Settings. ← and ↑ with no modifier
# reach the Pane: UIKit names these keys, and the name is not text for UIKit
# to type.
#
# The hardware ⌘⌫ is not checked: XCUITest's ⌘ and delete never reaches the
# app on the simulator (UIApplication.sendEvent gets no event for it), while
# on a real iPad keyboard it removes the line. ⌘← is the hardware check
# instead.
#
# The Key Row's ⌘ chords go through the same native module as a hardware
# keyboard's. e2e/key-row.sh presses ⌘ and delete, which reaches ghostty, and ⌘
# and v. src/lib/modifier-keys.test.ts proves that the
# Key Row makes the chord a hardware keyboard makes, and
# src/keyboard/keyboard-shortcuts.test.ts that a recorded chord takes the
# place of the default.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -euo pipefail
: "${MUXIFY_E2E_DEVICE:?Set MUXIFY_E2E_DEVICE to a simulator UDID}"

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/wait.sh"
. "$HERE/lib/xcui.sh"
PANE=0:0.0
KEYS="$MUXIFY_E2E_ROOT/command-keys"
mkdir -p "$KEYS"
echo 0 > "$KEYS/count"
echo 0 > "$KEYS/presses"

# Every chord starts at its default. The sandbox puts the settings back at
# the end, and the app is stopped while it runs this.
DATA="$(xcrun simctl get_app_container "$MUXIFY_E2E_DEVICE" dev.muxify.app data)"
SETTINGS="$DATA/Documents/muxify-settings.json"
[ ! -f "$SETTINGS" ] || python3 - "$SETTINGS" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop('keyboardShortcuts', None)
json.dump(settings, open(path, 'w'))
PY

pane() { tmux capture-pane -p "$@" -t "$PANE" | grep -v '^[[:space:]]*$' || true; }
typed_line() { pane | tail -1; }
typed_is() { [ "$(typed_line)" = "$1" ]; }
in_pane() { pane | grep -q "^$1\$"; }
pane_count() { tmux list-panes -t 0:0 | wc -l | tr -d ' '; }
panes_are() { [ "$(pane_count)" = "$1" ]; }
active_pane() { tmux display -p -t 0:0 '#{pane_index}'; }
active_is() { [ "$(active_pane)" = "$1" ]; }
cleared_all() { [ "$(pane -S -)" = '$' ]; }
fresh() {
  tmux kill-pane -a -t "$PANE" 2>/dev/null || true
  tmux send-keys -t "$PANE" C-c
  tmux send-keys -t "$PANE" C-u
  tmux send-keys -t "$PANE" clear Enter
  # The history is cleared only after clear has run.
  wait_until 5 "a bare prompt" typed_is '$' 2>/dev/null || true
  tmux clear-history -t "$PANE"
}
expect() { [ "$2" = "$3" ] && echo ok || echo "$1: wanted [$3], found [$2]"; }
# Waits for the line to be $1, and says whether it is.
expect_line() {
  wait_until 5 "the line $1" typed_is "$1" 2>/dev/null
  expect line "$(typed_line)" "$1"
}

check() {
  case "$1" in
    fresh) fresh; expect panes "$(pane_count)" 1 ;;
    # absence: a split from ⌘D, which now goes to ghostty
    one-pane) sleep 3; expect panes "$(pane_count)" 1 ;;
    two-panes)
      wait_until 5 "two Panes" panes_are 2 2>/dev/null
      # absence: a third Pane from a chord that ran twice
      sleep 2
      expect panes "$(pane_count)" 2
      ;;
    fresh-with-scrollback)
      fresh
      tmux send-keys -t "$PANE" 'seq 1 200' Enter
      wait_until 5 "seq to print 200" in_pane 200 2>/dev/null
      [ "$(pane -S - | wc -l | tr -d ' ')" -gt 200 ] && echo ok || echo "no Scrollback to clear"
      ;;
    cleared)
      wait_until 5 "the Pane and its Scrollback to clear" cleared_all 2>/dev/null
      expect "Pane and Scrollback" "$(pane -S -)" '$'
      ;;
    typed)
      fresh
      tmux send-keys -t "$PANE" -l 'echo one two'
      expect_line '$ echo one two'
      ;;
    active-pane-0 | active-pane-1)
      wait_until 5 "Pane ${1#active-pane-} active" active_is "${1#active-pane-}" 2>/dev/null
      expect "active Pane" "$(active_pane)" "${1#active-pane-}"
      ;;
    x-at-line-start) expect_line '$ Xecho one two' ;;
    x-before-last) expect_line '$ echo one twXo' ;;
    # fresh ran `clear` last.
    history-recalled) expect_line '$ clear' ;;
    *) echo "no check named $1" ;;
  esac
}

# The keys the app has taken from a hardware keyboard, by the key log in the
# App Log ("keyLog", which the sandbox turns on). A modifier alone is no key.
keys_got() {
  cat "$DATA"/Documents/muxify-logs/* 2>/dev/null \
    | grep -cE '"tag":"keys","text":"key 0x([0-9A-D][0-9A-F]|E[89A-F]|F[0-9A-F]) down"' || true
}

# The test wrote a step after step $1, or test process $2 has ended.
next_step() {
  local number=0 name
  kill -0 "$2" 2>/dev/null || return 0
  [ -f "$KEYS/step" ] && { read -r number name < "$KEYS/step" || true; }
  [ "${number:-0}" -gt "$1" ]
}

# Answers each step the test writes, until xcodebuild exits.
answer() {
  local last=0 number name verdict presses got pressed_before=0 got_before
  got_before=$(keys_got)
  while kill -0 "$1" 2>/dev/null; do
    # The test waits for each answer, so a long gap between steps only loops here.
    wait_until 600 "the next step of the test" next_step "$last" "$1" 2>/dev/null || continue
    number=0
    # The test writes no newline, so read reports end of file and still sets both.
    [ -f "$KEYS/step" ] && { read -r number name < "$KEYS/step" || true; }
    if [ "${number:-0}" -gt "$last" ]; then
      verdict=$(check "$name")
      presses=$(cat "$KEYS/presses" 2>/dev/null || echo 0)
      got=$(keys_got)
      # The simulator can lose a key that XCUITest pressed before UIKit gives
      # it to the app: UIApplication.sendEvent never sees it (#188). Then the
      # step says so, and e2e/failure_cause.py makes the verdict TOOL.
      if [ "$verdict" != ok ] && [ "$presses" -gt "$pressed_before" ] && [ "$got" = "$got_before" ]; then
        verdict="the app got none of the hardware keys that XCUITest pressed since the last step ($verdict)"
      fi
      pressed_before=$presses
      got_before=$got
      echo "  $number $name: $verdict"
      printf '%s' "$verdict" > "$KEYS/ack-$number"
      last=$number
    fi
  done
}

xcui_build "$HERE/command-keys/CommandKeysTests.swift" command-keys "$KEYS"

echo "Pressing the chords"
TEST_RUNNER_MUXIFY_KEYS_DIR="$KEYS" TEST_RUNNER_MUXIFY_UI_STATE="${MUXIFY_E2E_UI_STATE:-}" xcui_test -only-testing AgentDeviceRunnerUITests/CommandKeysTests &
TEST=$!
answer "$TEST"
if wait "$TEST"; then
  echo "PASS: every chord did what its Keyboard Shortcut or ghostty does"
else
  xcui_failures
  [ -f "$KEYS/screen.txt" ] && cp "$KEYS/screen.txt" "${TMPDIR:-/tmp}/muxify-command-keys-screen.txt" \
    && echo "The screen at the failure: ${TMPDIR:-/tmp}/muxify-command-keys-screen.txt"
  echo "FAIL: see the lines above"
  exit 1
fi
