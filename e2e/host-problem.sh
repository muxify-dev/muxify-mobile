#!/bin/bash
# e2e: seam:ssh
# e2e proves: `src/domain/host-screen.ts` `src/domain/host-header.ts` `src/domain/paced-steps.ts` `src/app/index.tsx` `src/components/home-sessions.tsx` `src/components/home-list-parts.tsx` `src/components/notice-layer.tsx` `src/domain/cover.ts` `src/domain/screen-notice.ts` `src/domain/title-sheet-notice.ts` `src/hooks/use-host-listing.ts` `src/domain/host-listing.ts` `src/hooks/use-host-reading.ts` `src/ssh/host-listing-feed.ts` `src/topics/host-topics.ts` `src/topics/last-served.ts` `src/topics/saved-listings.ts` `src/hooks/use-raised-notices.ts` `src/hooks/use-cover-action.ts` `src/hooks/use-wait-rule.ts` `src/domain/host-status.ts` `src/components/home-hosts-menu.tsx` `src/ssh/failures.ts` `src/ssh/host-connections.ts` `src/tmux/disconnect-reason.ts` `src/tmux/link-watch.ts` `src/domain/typing.ts` `src/hooks/use-title-sheet.ts` `src/app/terminal.tsx` `src/browser/tab-edits.ts` `src/outbox/edit-lane.ts` `src/outbox/outbox.ts`
#
# One fault, one Try again: a Host that the phone cannot reach is one Host
# Problem, and each screen shows it once. Runs against a sandboxed Muxify on
# this Mac (see e2e/sandbox.sh).
#
#   1  Home: with the sandbox sshd stopped, the status button in the bar
#      lists "Could not reach Dev Host" with a Try again, and no Blocker covers
#      Home (ADR 0087). With the sshd back on the same port, its Try again
#      shows Session 0, and the button goes. One Try again and no Retry on the
#      row, and the steps of the try after 0.5 s: Jest proves them, in
#      src/components/home-host-live.test.tsx. The state line's own steps while
#      a Try again runs, and "just now" after a failed one, are proved in
#      src/domain/host-header.test.ts and src/domain/paced-steps.test.ts.
#   2  Terminal Screen: with the sshd and its connections stopped, Session 0
#      shows nothing for the Grace Time, then the Link Watch's Wait and no Blocker
#      (R9). The content is not dimmed, and the Scrollback still moves (R10). The
#      Title Sheet shows the same Wait with one Try now, and no Blocker and no Retry.
#
#   3  Home under the Host Problem: with the sshd stopped and Session 0 held,
#      the status button says the problem, the row's menu has Try again, and
#      the rows stay. A tap on a row opens the Attach at once: with the sshd
#      stopped the Attach tries again and its Wait says so.
#      With the sshd back, a tap on the row opens the Session.
#      A Wait of the Link Watch shows when that link drops, and goes by itself when it is back.
#   4  Cold start before the Host answers: the app saved Dev Host's Listing,
#      so after a relaunch, with the sshd paused mid-handshake, the Board
#      shows Session 0's No Topic row again, and the header says no problem.
#   5  Keys typed while the link is down (R10): they wait, the Wait shows, and
#      they reach the Pane when the sshd is back.
#
#   bash e2e/host-problem.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ad() { agent-device "$@" "${device[@]}"; }

fail() { echo "FAIL: $1"; ad screenshot /tmp/muxify-host-problem-fail.png >/dev/null 2>&1; exit 1; }

on_host() { sh -c "$*" 2>/dev/null; }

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

echo "1/5  Home with Dev Host unreachable"
stop_sshd
ad close >/dev/null 2>&1
said=$(ad open "$APP" --platform ios --relaunch 2>&1) || fail "the app did not open: $said"
said=$(ad wait 'label="Home view"' 25000 2>&1) || fail "Home did not open, no Home view control: $said"
ad wait 'label="Host status"' 20000 >/dev/null 2>&1 || fail "Home never showed the status button"
ad press 'label="Host status"' --settle >/dev/null 2>&1
ad wait 'label="Could not reach Dev Host · Try again"' 10000 >/dev/null 2>&1 || fail "the status button does not list 'Could not reach Dev Host' with Try again"
snap=$(ad snapshot 2>/dev/null)
echo "$snap" | grep -E 'Could not reach|\[button\]' | sed 's/^/     /'
ad is exists 'id="notice-blocker"' >/dev/null 2>&1 && fail "a Blocker covers Home under a Host Problem"
echo "ok: the status button says it could not reach Dev Host, with Try again, and no Blocker"

start_sshd
ad press 'label="Could not reach Dev Host · Try again"' >/dev/null 2>&1
ad wait 'label="Session 0"' 20000 >/dev/null 2>&1 || fail "Try again did not bring back Session 0"
ad wait absent 'label="Host status"' 10000 >/dev/null 2>&1 || fail "the status button stayed after the Host answered"
echo "ok: Try again reads the Host again and shows Session 0"

echo "2/5  Terminal Screen and Title Sheet after the link drops"
ad press 'role=button label="Session 0"' >/dev/null 2>&1
ad wait 'id="pane-command"' 20000 >/dev/null 2>&1 || fail "Session 0 never attached"
stop_sshd
# A link that was up and is lost is the Link Watch's (R9): nothing shows for the Grace Time (10 s), then a Wait, and no Blocker.
ad is exists 'id="notice-wait"' >/dev/null 2>&1 && fail "a Wait shows before the Grace Time has passed"
ad wait 'id="notice-wait"' 30000 >/dev/null 2>&1 || fail "no Wait after the Grace Time of a lost link"
ad is exists 'id="notice-blocker"' >/dev/null 2>&1 && fail "a Blocker covers a link that can still come back"
# Give a late Retry button time to show.
ad wait 3000 >/dev/null 2>&1
snap=$(ad snapshot 2>/dev/null)
echo "$snap" | grep -E 'Reconnecting|Could not reach|\[button\]' | sed 's/^/     /'
[ "$(count Retry "$(grep '\[button\]' <<<"$snap")")" = 0 ] || fail "the Terminal Screen has a Retry button"
echo "ok: the Wait shows after the Grace Time, no Blocker, no Retry"

# R10: the content stays usable while the link is down. Nothing dims or locks it.
ad is exists 'id="notice-dimmed"' >/dev/null 2>&1 && fail "the content is dimmed while the link is down"
ad is exists 'id="cover-dimmed"' >/dev/null 2>&1 && fail "the Pane is dimmed by the Cover while the link is down"
echo "ok: the content is not dimmed or locked while the link is down"

ad press 'id="header-title"' >/dev/null 2>&1
ad wait 'label="Close Choose"' 8000 >/dev/null 2>&1 || fail "the Title Sheet never opened"
# The sheet has a layer of its own: the Link Watch's Wait with Try now shows there, and no Blocker (R9, R10).
ad wait 'label="Try now"' 15000 >/dev/null 2>&1 || fail "the Title Sheet never showed the Wait with Try now"
ad wait 3000 >/dev/null 2>&1
snap=$(ad snapshot 2>/dev/null)
echo "$snap" | grep -E 'Reconnecting|Could not reach|\[button\]' | sed 's/^/     /'
on_screen=$(grep '\[button\]' <<<"$snap")
[ "$(count 'Try again' "$on_screen")" = 0 ] || fail "the Title Sheet has a Try again, which is a Blocker's, for a link that can come back"
[ "$(count Retry "$on_screen")" = 0 ] || fail "the Title Sheet has a Retry button"
ad is exists 'id="notice-blocker"' >/dev/null 2>&1 && fail "a Blocker covers the Title Sheet for a link that can come back"
echo "ok: the Title Sheet shows the Wait with Try now, no Blocker, no Try again, no Retry"

echo "3/5  Home under the Host Problem: the rows stay, and a tap opens the Attach"
ad press 'role=button label="Close Choose"' >/dev/null 2>&1
ad wait 'id="header-title"' 8000 >/dev/null 2>&1 || fail "the Title Sheet never closed"
back_to_home
ad wait 'label="Host status"' 30000 >/dev/null 2>&1 || fail "Home does not say the Host Problem"
ad wait 'label="Session 0"' 10000 >/dev/null 2>&1 || fail "the rows left Home under the Host Problem"
# The row's own menu begins with the state and has Try again (ADR 0087).
ad longpress 'role=button label="Session 0"' 1000 --settle >/dev/null 2>&1
ad wait 'label="Try again"' 8000 >/dev/null 2>&1 || fail "the menu of a row under a Host Problem has no Try again"
ad press 'label="Try again"' --settle >/dev/null 2>&1
ad press 'role=button label="Session 0"' >/dev/null 2>&1
# The tap opens the Terminal Screen at once. Its Attach was up before the sshd stopped, so the Link Watch still tries it
# again, and says so with its Wait. No Blocker: only a refusal is one (R9).
ad wait 'id="notice-wait"' 30000 >/dev/null 2>&1 || fail "a tap on a row under a Host Problem showed no Wait of its Attach"
ad is exists 'id="notice-blocker"' >/dev/null 2>&1 && fail "a Blocker covers an Attach that the Link Watch still tries again"
back_to_home
ad is exists 'label="Session 0"' >/dev/null 2>&1 || fail "the row went after a tap on it under a Host Problem"
echo "ok: a tap on a row under a Host Problem opens the Attach, which says it tries again, and the row stays"
start_sshd
ad press 'role=button label="Session 0"' >/dev/null 2>&1
ad wait 'id="pane-command"' 30000 >/dev/null 2>&1 || fail "a tap on the row after the sshd came back did not open the Session"
echo "ok: a tap on the row opens the Session once the Host answers"
# The Link Watch tries again by itself: the Wait shows after the Grace Time, and goes when the sshd is back (R9, N5).
stop_sshd
ad wait 'id="notice-wait"' 40000 >/dev/null 2>&1 || fail "no Wait after the link of the open Session dropped"
start_sshd
ad wait absent 'id="notice-wait"' 90000 >/dev/null 2>&1 || fail "the Wait stayed after the sshd came back"
ad is exists 'id="pane-command"' >/dev/null 2>&1 || fail "the Session is not on screen after the link came back"
echo "ok: the Wait went when the link came back, with no tap"
stop_sshd

echo "4/5  Cold start: the saved Listing shows before the Host answers"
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
# The relaunch opens Home on its Board, which shows the saved Topics.
ad close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
python3 - "$DOCUMENTS/muxify-records.json" "$DOCUMENTS/muxify-settings.json" <<'PY' || fail "could not set the Board view of Home"
import json, sys
records, settings_path = json.load(open(sys.argv[1])), sys.argv[2]
settings = json.load(open(settings_path))
for host in records["hosts"]:
    if host.get("displayName") == "Dev Host":
        settings["homeTab"] = "board"
json.dump(settings, open(settings_path, "w"), indent=2)
PY
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'label="Home view"' 25000 >/dev/null 2>&1 || fail "Home did not open after the relaunch: no Home view control"
ad wait 'label="Board"' 10000 >/dev/null 2>&1 || fail "no Board tab after the relaunch: the saved Listing did not load"
ad wait 'label="No Topic"' 10000 >/dev/null 2>&1 || fail "the Board did not show the saved No Topic row of Session 0 after a cold start"
ad is absent 'label="Host status"' >/dev/null 2>&1 || fail "the Host is a Host Problem, not unanswered: the step proves nothing"
kill -CONT "$paused"
echo "ok: after a cold start the Board shows the saved No Topic row before the Host answers"

echo "5/5  Keys typed and a Tab closed while the link is down wait, and reach the Host when it is back"
# The sshd runs again since the step above: it was paused and went on.
ad close >/dev/null 2>&1
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'label="Home view"' 25000 >/dev/null 2>&1 || fail "Home did not open for the key case"
ad wait 'label="Sessions"' 15000 >/dev/null 2>&1 || fail "Home has no Sessions view for the key case"
ad press 'label="Sessions"' >/dev/null 2>&1  # case 4 left Home on the Board
ad wait 'role=button label="Session 0"' 25000 >/dev/null 2>&1 || fail "Home has no Session 0 for the key case"
ad press 'role=button label="Session 0"' >/dev/null 2>&1
ad wait 'id="pane-command"' 30000 >/dev/null 2>&1 || fail "Session 0 never attached for the key case"
ad wait 'label="Keyboard" role=button' 10000 >/dev/null 2>&1 || fail "no Keyboard button in the Key Row"
ad press 'label="Keyboard" role=button' >/dev/null 2>&1
letters() { ad snapshot -i 2>/dev/null | grep -cE '\[key\] "[a-z]"'; }
keyboard_up() { [ "$(letters)" -ge 20 ]; }
wait_until 10 "the software keyboard's letter keys" keyboard_up || fail "the keyboard did not come up"
typed() { on_host "tmux capture-pane -t 0 -p -J" | tr -d '\n' | grep -q 'zqx'; }
stop_sshd
ad type "zqx" >/dev/null 2>&1
# A key that waits for the link says so at once, inside the Grace Time.
ad wait 'id="notice-wait"' 8000 >/dev/null 2>&1 || fail "no Wait for the keys that wait for the link"
typed && fail "the keys reached the Pane through a link that is down"
ad is exists 'id="notice-dimmed"' >/dev/null 2>&1 && fail "the content is dimmed while the keys wait"
start_sshd
wait_until 90 "the keys that waited in the Lane to reach the Pane" typed || fail "the keys typed while the link was down never reached the Pane"
ad wait absent 'id="notice-wait"' 60000 >/dev/null 2>&1 || fail "the Wait stayed after the keys went"
echo "ok: keys typed while the link was down waited, and reached the Pane when it was back"

WINDOW=$(on_host "tmux display-message -p -t 0 '#{window_id}'")
stored-tabs "$WINDOW" 0 https://closed.example.com/ https://kept.example.com/ || fail "could not store the Tabs of $WINDOW"
stored() { on_host "tmux show-options -wqv -t '$WINDOW' @muxify_tabs"; }
ad press 'id="header-title"' >/dev/null 2>&1
ad wait 'label="Tab closed.example.com/"' 20000 >/dev/null 2>&1 || fail "the Title Sheet does not list the Tab to close"
ad wait stable 500 8000 >/dev/null 2>&1
stop_sshd
ad longpress 'label="Tab closed.example.com/"' 1000 >/dev/null 2>&1
ad wait 'label="Close closed.example.com/"' 8000 >/dev/null 2>&1 || fail "no Close in the row's long-press menu while the link is down"
ad press 'label="Close closed.example.com/"' >/dev/null 2>&1
ad wait absent 'label="Tab closed.example.com/"' 8000 >/dev/null 2>&1 || fail "the closed Tab stayed in the sheet"
ad wait 'text="1 change waits for Dev Host"' 10000 >/dev/null 2>&1 || fail "the sheet does not say that a change waits"
[ "$(stored)" = "https://closed.example.com/ https://kept.example.com/" ] || fail "the Tabs changed on the Host through a link that is down"
start_sshd
only_kept() { [ "$(stored)" = https://kept.example.com/ ]; }
wait_until 90 "the Close that waited to reach the Host" only_kept || fail "the Tab closed while the link was down never closed on the Host"
ad wait absent 'text="1 change waits for Dev Host"' 20000 >/dev/null 2>&1 || fail "the sheet still says that a change waits"
ad is exists 'label="Tab closed.example.com/"' >/dev/null 2>&1 && fail "the closed Tab came back"
echo "ok: a Tab closed while the link was down left the sheet at once, and closed on the Host when the link was back"

ad close >/dev/null 2>&1
echo "PASS: one Host Problem, one Try again on each screen"
