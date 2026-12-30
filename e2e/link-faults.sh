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
ad open dev.muxify.app --platform ios --relaunch >/dev/null
ad wait 'role=button label="Session 0"' 30000 >/dev/null || fail "Session 0 did not load"
ad press 'role=button label="Session 0"' >/dev/null
ad wait 'id="pane-command"' 20000 >/dev/null || fail "no Pane"
wait_until 10 "the first Control Connection" connected || fail "no control client"
pane=$(tmux display -p -t 0 '#{pane_id}')
. "$(dirname "$0")/host-problem/stages.sh"
check_stages link_fault on connection.drops '{"downMs":"until-end"}'
wait_until 10 "the control client to leave" dropped || fail "the link stayed open"
ad is text 'id="attached-session"' 0 >/dev/null || fail "the Session left the screen"
ad press 'id="header-doing"' >/dev/null || fail "could not tap Try now"
ad wait 'id="header-doing" label="Trying now…"' 3000 >/dev/null || fail "no retry progress"
capture trying
ad is absent 'label="Close Choose"' >/dev/null || fail "Try now opened the Title Sheet"
cat e2e/lib/Screen.swift e2e/host-problem/appearance.swift | swift - "$SHOTS" trying
link_fault off connection.drops
wait_until 60 "a new Control Connection" connected || fail "the link did not return"
ad wait absent 'id="header-doing"' 30000 >/dev/null || fail "the Wait stayed after recovery"
ad is text 'id="attached-session"' 0 >/dev/null || fail "the Session changed"
[ "$(tmux display -p -t 0 '#{pane_id}')" = "$pane" ] || fail "the Pane changed"
echo "PASS: the Control Connection left and returned to the same Session and Pane"
