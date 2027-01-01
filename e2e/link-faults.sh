#!/bin/bash
# e2e: seam:link-faults
# e2e proves: `src/dev/sandbox-link-faults.ts` `src/ssh/link-faults/*` `src/app/_layout.tsx` `e2e/sandbox.sh` `e2e/failure_cause.py`
[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -euo pipefail
. "$(dirname "$0")/wait.sh"
ad() { agent-device "$@" --udid "$SIMULATOR_UDID"; }
fail() { echo "FAIL: $1"; exit 1; }

case "$(tmux display -p '#{socket_path}')" in "$MUXIFY_E2E_ROOT"/*) ;; *) fail "not the sandbox socket" ;; esac
clients() { tmux list-clients -t 0 -F '#{client_control_mode}' | grep -c '^1$' || true; }
connected() { [ "$(clients)" -gt 0 ]; }
dropped() { [ "$(clients)" = 0 ]; }
tmux rename-window -t '=0:0' web-dev
tmux new-window -d -t '=0:' -n logs
ad open dev.muxify.app --platform ios --relaunch >/dev/null
ad wait 'role=button label="Session 0"' 30000 >/dev/null || fail "Session 0 did not load"
ad press 'role=button label="Session 0"' >/dev/null
ad wait 'id="pane-command"' 20000 >/dev/null || fail "no Pane"
wait_until 10 "the first Control Connection" connected || fail "no control client"
pane=$(tmux display -p -t 0 '#{pane_id}')
evidence=${MUXIFY_E2E_EVIDENCE:-$MUXIFY_E2E_ROOT/link-faults.failure}
pictures=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}/title
mkdir -p "$pictures"
sheet_picture() {
  ad snapshot --json >"$pictures/$1.json"
  xcrun simctl io "$SIMULATOR_UDID" screenshot "$pictures/$1.png"
}
open_sheet() {
  ad press 'id="header-title"' >/dev/null
  ad wait 'role=button label="logs"' 8000 >/dev/null || fail "no logs Window"
  ad wait stable 500 8000 >/dev/null
}
close_sheet() {
  ad press 'role=button label="Close Choose"' >/dev/null
  ad wait absent 'label="Close Choose"' 8000 >/dev/null
  ad wait stable 500 8000 >/dev/null
}
# A refused dial ends "Trying now…" after 1 s, before the picture. So the dial gets no answer while the suite takes the tree and the picture.
hold_dial() { link_fault on connection.no-answer && link_fault off connection.drops || fail "could not hold the dial"; }
refuse_dial() { link_fault on connection.drops '{"downMs":"until-end"}' && link_fault off connection.no-answer || fail "could not refuse the dial"; }
ad wait stable 500 8000 >/dev/null
open_sheet
sheet_picture available
close_sheet
. "$(dirname "$0")/host-problem/stages.sh"
check_stages link_fault on connection.drops '{"downMs":"until-end"}'
wait_until 10 "the control client to leave" dropped || fail "the link stayed open"
ad is text 'id="attached-session"' 0 >/dev/null || fail "the Session left the screen"
hold_dial
ad press 'id="header-doing"' >/dev/null || fail "could not tap Try now"
ad wait 'id="header-doing" label="Trying now…"' 3000 >/dev/null || fail "no retry progress"
capture trying
refuse_dial
ad is absent 'label="Close Choose"' >/dev/null || fail "Try now opened the Title Sheet"
cat e2e/lib/Screen.swift e2e/host-problem/appearance.swift | swift - "$SHOTS" trying
open_sheet
ad wait 'label="No answer · Try now"' 10000 >/dev/null || fail "no retry in Choose"
sheet_picture unavailable
hold_dial
ad press 'role=button label="No answer · Try now"' >/dev/null
ad wait 'label="Trying now…"' 3000 >/dev/null || fail "no progress in Choose"
sheet_picture trying
refuse_dial
cat e2e/lib/Screen.swift e2e/lib/TitleSheet.swift | swift - "$pictures"
close_sheet
link_fault off connection.drops
wait_until 60 "a new Control Connection" connected || fail "the link did not return"
ad wait absent 'id="header-doing"' 30000 >/dev/null || fail "the Wait stayed after recovery"
ad is text 'id="attached-session"' 0 >/dev/null || fail "the Session changed"
[ "$(tmux display -p -t 0 '#{pane_id}')" = "$pane" ] || fail "the Pane changed"
echo "PASS: the Control Connection left and returned to the same Session and Pane"
