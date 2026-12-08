#!/bin/bash
# e2e: seam:tmux-control
# e2e proves: `src/app/terminal.tsx` `src/components/terminal-header.tsx` `src/components/title-sheet.tsx` `src/components/options-sheet.tsx` `src/hooks/use-title-sheet.ts` `src/hooks/use-terminal-actions.ts` `src/tmux/attach.ts` `src/tmux/topology.ts` `src/tmux/client-sizing.ts`
#
# The Terminal Screen's Header: the title, the Title Sheet and the ⋯ Options.
#
# What this proves, against the sandbox's Session 0:
#
#   1  a Window made on the Host is a row of the Title Sheet
#   2  Font size − and + change the setting live: the Surface reflows, reports
#      a new grid, and tmux's Window follows it both ways
#   3  Copy Pane text puts the Pane's text on the clipboard
#   4  Disconnect ends the Attach, so the Host has no Client of it left, and
#      lands on Home
#
# Not here: the title, the Session name over the program, is
# src/components/terminal-header.test.tsx. A Topic opened from the chooser
# in the current Attach is e2e/unread-on-visit.sh and e2e/topic-place.sh.
#
# The Surface renders with Metal, so what it shows is never in the
# accessibility tree. Each check reads the Host instead: tmux's Window size for
# the font, the clipboard for the Pane text, `list-clients` for the Attach.
#
# The Title Sheet has only Windows by default, so the app's settings get its
# Sessions list for the run. The sandbox puts the settings back.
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

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios --relaunch "${device[@]}" >/dev/null 2>&1
  agent-device wait text "Dev Host" 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' --settle >/dev/null 2>&1
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  # The program line renders once the Topology has an active Pane, which the
  # Attach reads only after it is connected on a settled grid.
  agent-device wait 'id="pane-command"' 20000 >/dev/null 2>&1 \
    || fail "the header never showed a program, so the Attach never connected"
}

# Taps the title until the Title Sheet is up. A press during a push, a pop or
# a sheet's move can be lost, so the screen stands still first.
open_title_sheet() {
  agent-device wait stable 500 8000 >/dev/null 2>&1
  for _ in 1 2 3; do
    agent-device press 'id="header-title"' >/dev/null 2>&1
    agent-device wait 'label="Close Choose"' 3000 >/dev/null 2>&1 && return 0
  done
  fail "the Title Sheet never opened"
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

echo "0/4  a Session with one Window, and the Pane at a prompt"
python3 - "$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
records = json.load(open(path.replace('muxify-settings.json', 'muxify-records.json')))
settings['chooserListPreferences'] = {host['id']: ['sessions', 'windows'] for host in records['hosts']}
json.dump(settings, open(path, "w"))
PY
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; \
    tmux send-keys -t '$SESSION:' C-c; tmux send-keys -t '$SESSION:' 'clear' Enter; true" \
  || fail "could not reach the dev Host"
attach

echo "1/4  a Window made on the Host is a row of the Title Sheet"
on_host "tmux new-window -t '$SESSION:' -n logs; tmux select-window -t '$SESSION:0'"
open_title_sheet
agent-device press 'label="Windows"' >/dev/null 2>&1
agent-device wait 'label="logs"' 8000 >/dev/null 2>&1 || fail "the logs Window is not in the Title Sheet"
agent-device is exists 'label="Sessions"' >/dev/null 2>&1 || fail "the chooser has no Sessions tab"
agent-device press 'label="Close Choose"' >/dev/null 2>&1
agent-device wait absent 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Title Sheet did not close"
echo "     logs listed in Windows"

echo "2/4  Font size − grows the Window, and Font size + brings it back"
BEFORE=$(window)
option "Font size −"
wait_until 10 "the Window to grow" window_grew "$BEFORE" || fail "Font size − did not grow the Window: $BEFORE → $(window)"
SMALLER=$(window)
echo "     $BEFORE → $SMALLER at the smaller font"
option "Font size +"
wait_until 10 "the Window back at $BEFORE" window_is "$BEFORE" || fail "Font size + did not bring the Window back: $BEFORE → $(window)"
echo "     and back to $BEFORE"

echo "3/4  Copy Pane text puts the Pane on the clipboard"
on_host "tmux send-keys -t '$SESSION:' 'echo $MARKER' Enter"
# Copy Pane text reads the Pane from tmux, so the echo's output must be there.
wait_until 5 "the marker in the Pane" pane_has_line "$MARKER" || fail "echo $MARKER did not run"
option "Copy Pane text"
noted "Copy Pane text" "Pane text copied"
xcrun simctl pbpaste "${MUXIFY_E2E_DEVICE:-booted}" | grep -q "$MARKER" \
  || fail "the clipboard does not hold the Pane's text"
echo "     the marker is on the clipboard"

echo "4/4  Disconnect ends the Attach and returns to the Host Screen"
option "Disconnect" bottom
agent-device wait 'label="Host Options"' 8000 >/dev/null 2>&1 || fail "Disconnect did not return to the Host Screen"
wait_until 10 "no Client of the Attach on the Host" no_attach_clients \
  || fail "the Host still has $(attach_clients) Client(s) on Session $SESSION after Disconnect"
echo "     Host Screen, and no Client left on the Host"

agent-device close >/dev/null 2>&1
on_host "tmux kill-window -a -t '$SESSION:0' 2>/dev/null; true"
echo
echo "PASS: the Title Sheet lists the Host's Windows, the font follows the"
echo "      Options menu live both ways, Copy Pane text reaches the clipboard,"
echo "      and Disconnect leaves no Client behind."
