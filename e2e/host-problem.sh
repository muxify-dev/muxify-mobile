#!/bin/bash
# e2e: seam:ssh
# e2e proves: `src/domain/host-screen.ts` `src/components/notice-layer.tsx` `src/domain/cover.ts` `src/domain/screen-notice.ts` `src/domain/title-sheet-notice.ts` `src/hooks/use-host-listing.ts` `src/topics/saved-listings.ts` `src/hooks/use-raised-notices.ts` `src/hooks/use-cover-action.ts` `src/ssh/failures.ts` `src/ssh/host-connections.ts` `src/tmux/disconnect-reason.ts`
#
# One fault, one Try again: a Host that the phone cannot reach is one Host
# Problem, and each screen shows it once. Runs against a sandboxed Muxify on
# this Mac (see e2e/sandbox.sh).
#
#   1  Host Screen: with the sandbox sshd stopped, Dev Host shows
#      "Could not reach Dev Host" with a Try again. With the sshd back on the
#      same port, Try again shows Session 0. One Try again and no Retry on the
#      row, and "Trying again…" with the reason while it runs: Jest proves
#      them, in src/components/host-screen-live.test.tsx.
#   2  Terminal Screen: with the sshd and its connections stopped, Session 0
#      shows the Cover Blocker. The Title Sheet then has its own Blocker with
#      exactly one Try again, and no screen shows Retry.
#
#   3  Host Screen under the Host Problem: with the sshd stopped and Session 0
#      held, the rows are dimmed, and a tap on one opens nothing.
#   4  Cold start before the Host answers: the app saved Dev Host's Listing,
#      so after a relaunch, with the sshd paused mid-handshake, the Board
#      shows Session 0's No Topic row again.
#
#   bash e2e/host-problem.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ad() { agent-device "$@" "${device[@]}"; }

fail() { echo "FAIL: $1"; ad screenshot /tmp/muxify-host-problem-fail.png >/dev/null 2>&1; exit 1; }

# The button lines of the screen, as agent-device reads them.
buttons() { ad snapshot 2>/dev/null | grep '\[button\]'; }
count() { grep -c "\"$1\"" <<<"$2"; }

# Stops the sandbox sshd and every process under it, so open SSH sessions end
# too. The PIDs come from the sshd's own PidFile, never from a name match.
descendants() {
  local child
  for child in $(pgrep -P "$1"); do
    echo "$child"
    descendants "$child"
  done
}
gone() { ! kill -0 "$1" 2>/dev/null; }
stop_sshd() {
  local pid
  pid=$(cat "$MUXIFY_E2E_ROOT/sshd.pid") || fail "no sshd.pid in the sandbox"
  kill $(descendants "$pid") "$pid" 2>/dev/null
  wait_until 5 "the sandbox sshd to stop" gone "$pid" || fail "the sandbox sshd did not stop"
  port=$(awk '/^Port /{print $2}' "$MUXIFY_E2E_ROOT/sshd_config")
  ! nc -z 127.0.0.1 "$port" 2>/dev/null || fail "the sandbox sshd still answers on $port"
}
start_sshd() {
  /usr/sbin/sshd -f "$MUXIFY_E2E_ROOT/sshd_config" -E "$MUXIFY_E2E_ROOT/sshd.log" || fail "the sandbox sshd did not start again"
  wait_until 5 "the sandbox sshd on port $port" nc -z 127.0.0.1 "$port" \
    || fail "the sandbox sshd does not answer on $port"
}

echo "1/4  Host Screen with Dev Host unreachable"
stop_sshd
ad close >/dev/null 2>&1
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'label="Host Dev Host"' 25000 >/dev/null 2>&1 || fail "Home never showed Dev Host"
ad press 'label="Host Dev Host"' >/dev/null 2>&1
ad wait 'label="Host Options"' 15000 >/dev/null 2>&1 || fail "the Host Screen never opened"
ad wait 'label="Try again"' 20000 >/dev/null 2>&1 || fail "the Host Screen never offered Try again"
snap=$(ad snapshot 2>/dev/null)
echo "$snap" | grep -E 'Could not reach|\[button\]' | sed 's/^/     /'
grep -q 'Could not reach Dev Host' <<<"$snap" || fail "no 'Could not reach Dev Host' on the Host Screen"
echo "ok: the Host Screen says it could not reach Dev Host, with Try again"

start_sshd
ad press 'label="Try again"' >/dev/null 2>&1
ad wait 'label="Session 0"' 20000 >/dev/null 2>&1 || fail "Try again did not bring back Session 0"
ad is absent 'label="Try again"' >/dev/null 2>&1 || fail "Try again stayed after the Host answered"
echo "ok: Try again reads the Host again and shows Session 0"

echo "2/4  Terminal Screen and Title Sheet after the link drops"
ad press 'label="Session 0"' >/dev/null 2>&1
ad wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Session 0 never attached"
stop_sshd
ad wait 'id="notice-blocker"' 30000 >/dev/null 2>&1 || fail "no Cover Blocker after the link dropped"
# Give a late Retry button time to show.
ad wait 3000 >/dev/null 2>&1
snap=$(ad snapshot 2>/dev/null)
echo "$snap" | grep -E 'Connection lost|Could not reach|\[button\]' | sed 's/^/     /'
[ "$(count Retry "$(grep '\[button\]' <<<"$snap")")" = 0 ] || fail "the Terminal Screen has a Retry button"
echo "ok: the Cover Blocker shows, no Retry"

ad press 'id="header-title"' >/dev/null 2>&1
ad wait 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Title Sheet never opened"
# The sheet draws its own Blocker: wait for it, then look for a second Try again or a Retry that comes late
ad wait 'label="Try again"' 15000 >/dev/null 2>&1 || fail "the Title Sheet never showed its own Try again"
ad wait 3000 >/dev/null 2>&1
snap=$(ad snapshot 2>/dev/null)
echo "$snap" | grep -E 'Connection lost|Could not reach|\[button\]' | sed 's/^/     /'
on_screen=$(grep '\[button\]' <<<"$snap")
[ "$(count 'Try again' "$on_screen")" = 1 ] || fail "the Title Sheet has $(count 'Try again' "$on_screen") Try again buttons"
[ "$(count Retry "$on_screen")" = 0 ] || fail "the Title Sheet has a Retry button"
echo "ok: the Title Sheet has exactly one Try again, no Retry"

echo "3/4  Host Screen under the Host Problem: a dimmed row takes no tap"
ad press 'role=button label="Close Choose"' >/dev/null 2>&1
ad wait 'id="header-title"' 8000 >/dev/null 2>&1 || fail "the Title Sheet never closed"
ad press 'label="Back"' >/dev/null 2>&1
ad wait 'label="Host Options"' 15000 >/dev/null 2>&1 || fail "the Host Screen never came back"
ad wait 'id="notice-dimmed"' 30000 >/dev/null 2>&1 || fail "the rows are not dimmed under the Host Problem"
ad press 'label="Session 0"' >/dev/null 2>&1
ad wait 3000 >/dev/null 2>&1
ad is absent 'id="pane-command"' >/dev/null 2>&1 || fail "a tap on a dimmed row opened the Session"
ad is exists 'label="Host Options"' >/dev/null 2>&1 || fail "the Host Screen is gone after a tap on a dimmed row"
echo "ok: a tap on a dimmed row opens nothing"

echo "4/4  Cold start: the saved Listing shows before the Host answers"
DOCUMENTS="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents"
python3 - "$DOCUMENTS/muxify-records.json" <<'PY' || fail "the records hold no saved Listing of Dev Host"
import json, sys
records = json.load(open(sys.argv[1]))
hosts = {host["id"] for host in records["hosts"] if host.get("displayName") == "Dev Host"}
assert any(entry["hostId"] in hosts for entry in records.get("listings", [])), records.get("listings")
PY
# A paused sshd takes the phone's dial and never answers it, so the Host
# stays unanswered, not a Host Problem, while the step looks.
start_sshd
paused=$(cat "$MUXIFY_E2E_ROOT/sshd.pid") || fail "no sshd.pid in the sandbox"
trap 'kill -CONT "$paused" 2>/dev/null' EXIT
kill -STOP "$paused" || fail "could not pause the sandbox sshd"
# The relaunch opens Dev Host on its Board, which shows the saved Topics.
ad close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
python3 - "$DOCUMENTS/muxify-records.json" "$DOCUMENTS/muxify-settings.json" <<'PY' || fail "could not set the Board tab for Dev Host"
import json, sys
records, settings_path = json.load(open(sys.argv[1])), sys.argv[2]
settings = json.load(open(settings_path))
for host in records["hosts"]:
    if host.get("displayName") == "Dev Host":
        settings.setdefault("hostScreenTabs", {})[host["id"]] = "board"
json.dump(settings, open(settings_path, "w"), indent=2)
PY
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'label="Host Dev Host"' 25000 >/dev/null 2>&1 || fail "Home never showed Dev Host after the relaunch"
ad press 'label="Host Dev Host"' >/dev/null 2>&1
ad wait 'label="Host Options"' 15000 >/dev/null 2>&1 || fail "the Host Screen never opened after the relaunch"
ad wait 'label="Board"' 10000 >/dev/null 2>&1 || fail "no Board tab after the relaunch: the saved Listing did not load"
ad wait 'label="No Topic"' 10000 >/dev/null 2>&1 || fail "the Board did not show the saved No Topic row of Session 0 after a cold start"
ad is absent 'id="notice-dimmed"' >/dev/null 2>&1 || fail "the Host is a Host Problem, not unanswered: the step proves nothing"
kill -CONT "$paused"
echo "ok: after a cold start the Board shows the saved No Topic row before the Host answers"

ad close >/dev/null 2>&1
echo "PASS: one Host Problem, one Try again on each screen"
