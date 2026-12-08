#!/bin/bash
# e2e: seam:tmux-control
# e2e proves: `src/app/terminal.tsx` `src/components/terminal-header.tsx` `src/components/options-sheet.tsx` `src/hooks/use-terminal-actions.ts` `src/tmux/attach.ts` `src/tmux/topology.ts` `src/tmux/client-sizing.ts`
#
# The Terminal Screen's Header: the ⋯ Options.
#
# What this proves, against the sandbox's Session 0:
#
#   1  Font size − and + change the setting live: the Surface reflows, reports
#      a new grid, and tmux's Window follows it both ways
#   2  Copy Pane text puts the Pane's text on the clipboard
#   3  Disconnect ends the Attach, so the Host has no Client of it left, and
#      lands on Home, and the Last Place is cleared
#
# Not here: the title, the Session name over the program, is
# src/components/terminal-header.test.tsx, and the Title Sheet's Windows are
# e2e/session-window-actions.sh. A Topic opened from the chooser
# in the current Attach is e2e/unread-on-visit.sh and e2e/topic-place.sh.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Host instead: tmux's Window size for
# the font, the clipboard for the Pane text, `list-clients` for the Attach.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/header.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
SESSION=0
MARKER=header-e2e-marker

# Runs a command on the dev Host, which is this Mac, in the sandbox.
on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

# `=0:`, not `0`: tmux reads a bare `0` as Window 0 of the newest Session, and
# that can be a Session made after Session 0.
window() { on_host "tmux display-message -p -t '=$SESSION:' '#{window_width}x#{window_height}'"; }
window_is() { [ "$(window)" = "$1" ]; }
window_sized() { ! window_is 80x24; }
# The Window is wider and taller than $1, a `<width>x<height>`.
window_grew() {
  python3 - "$1" "$(window)" <<'PY'
import sys
(bw, bh), (sw, sh) = (map(int, a.split('x')) for a in sys.argv[1:3])
sys.exit(0 if sw > bw and sh > bh else 1)
PY
}
pane_has_line() { on_host "tmux capture-pane -p -t '=$SESSION:'" | grep -qx "$1"; }
# The Clients of an Attach. The Host Server's Listener stays while the Host
# Screen holds the Connection. It attaches with ignore-size and can sit in any
# Session: it is not the Attach's.
attach_clients() { on_host "tmux list-clients -F '#{client_flags}'" | grep -vc ignore-size; }
no_attach_clients() { [ "$(attach_clients)" = 0 ]; }
# Disconnect forgets the Last Place, which a cold start with Reconnect on start would open.
RECORDS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-records.json"
no_last_place() { python3 -c 'import json, sys; sys.exit(json.load(open(sys.argv[1])).get("lastPlace") is not None)' "$RECORDS"; }

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
  agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  # The program line renders once the Topology has an active Pane, which the
  # Attach reads only after it is connected on a settled grid.
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
    || fail "the header never showed a program, so the Attach never connected"
}

# Opens ⋯ and presses one of its items. Pressed again if the menu did not come
# up: a press landing while the screen is still settling does nothing at all.
# With `bottom`, the menu is swiped to its end first. On an iPhone the menu is
# two pages, and its last items are below the menu's glass, although they read
# as visible. `agent-device scroll` does not move the menu, so the swipe starts
# on Font size −, an item in the menu.
option() {
  for _ in 1 2 3; do
    agent-device press 'label="Options"' >/dev/null 2>&1
    if agent-device wait "role=button label=\"$1\"" 3000 >/dev/null 2>&1; then
      if [ "${2:-}" = bottom ]; then
        read -r X Y < <(agent-device snapshot -i --json 2>/dev/null | python3 -c '
import json, sys
for n in json.load(sys.stdin)["data"]["nodes"]:
    if n.get("label") == "Font size −":
        r = n["rect"]; print(int(r["x"] + r["width"] / 2), int(r["y"] + r["height"] / 2)); break')
        agent-device swipe "$X" "$Y" "$X" "$((Y - 250))" >/dev/null 2>&1
        agent-device wait "role=button label=\"$1\"" 3000 >/dev/null 2>&1
      fi
      # By role: a menu item is a cell and a button under one label.
      agent-device press "role=button label=\"$1\"" >/dev/null 2>&1
      return 0
    fi
  done
  fail "the Options menu never offered $1"
}

# Waits for the Note an action ends with. It goes by itself after 4 s.
noted() {
  agent-device wait "label=\"$2\"" 8000 >/dev/null 2>&1 || fail "$1 showed no Note"
}

echo "0/3  a Session with one Window, and the Pane at a prompt"
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; \
    tmux send-keys -t '$SESSION:' C-c; tmux send-keys -t '$SESSION:' 'clear' Enter; true" \
  || fail "could not reach the dev Host"
attach
# The Attach sizes the Window to the Surface a moment after it connects, and
# the screen still moves then. Until it stands still, the Window can change
# again and a press of ⋯ can be lost, so the font step waits for both.
agent-device wait stable 500 8000 >/dev/null 2>&1
wait_until 10 "the Window at the Surface's size" window_sized || fail "the Attach never sized the Window: $(window)"

echo "1/3  Font size − grows the Window, and Font size + brings it back"
BEFORE=$(window)
option "Font size −"
wait_until 10 "the Window to grow" window_grew "$BEFORE" || fail "Font size − did not grow the Window: $BEFORE → $(window)"
SMALLER=$(window)
echo "     $BEFORE → $SMALLER at the smaller font"
option "Font size +"
wait_until 10 "the Window back at $BEFORE" window_is "$BEFORE" || fail "Font size + did not bring the Window back: $BEFORE → $(window)"
echo "     and back to $BEFORE"

echo "2/3  Copy Pane text puts the Pane on the clipboard"
on_host "tmux send-keys -t '$SESSION:' 'echo $MARKER' Enter"
# Copy Pane text reads the Pane from tmux, so the echo's output must be there.
wait_until 5 "the marker in the Pane" pane_has_line "$MARKER" || fail "echo $MARKER did not run"
option "Copy Pane text"
noted "Copy Pane text" "Pane text copied"
xcrun simctl pbpaste "${MUXIFY_E2E_DEVICE:-booted}" | grep -q "$MARKER" \
  || fail "the clipboard does not hold the Pane's text"
echo "     the marker is on the clipboard"

echo "3/3  Disconnect ends the Attach and returns to the Host Screen"
option "Disconnect" bottom
agent-device wait 'label="Host Options"' 8000 >/dev/null 2>&1 || fail "Disconnect did not return to the Host Screen"
wait_until 10 "no Client of the Attach on the Host" no_attach_clients \
  || fail "the Host still has $(attach_clients) Client(s) on Session $SESSION after Disconnect"
wait_until 5 "no Last Place in the records" no_last_place || fail "the Last Place survived the Disconnect"
echo "     Host Screen, no Client left on the Host, and no Last Place"

agent-device close >/dev/null 2>&1
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true"
echo
echo "PASS: the font follows the"
echo "      Options menu live both ways, Copy Pane text reaches the clipboard,"
echo "      and Disconnect leaves no Client and no Last Place behind."
