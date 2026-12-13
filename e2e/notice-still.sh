#!/bin/bash
# e2e: drawing:notice-still
# e2e proves: `src/components/notice-layer.tsx` `src/components/banner.tsx` `src/app/logs.tsx` `src/app/hosts/*`
#
# A Banner floats over the content and never moves it (ADR 0071). A row under
# the finger keeps its frame when a Banner comes and when it goes. Runs against
# a sandboxed Muxify on this Mac (see e2e/sandbox.sh).
#
#   1  Logs page: a tap on Copy log shows the Note "Log copied". Copy log and
#      the rows around it keep their frames while the Note shows and after it
#      goes.
#   2  Host Screen: with the sandbox sshd stopped, the Blocker shows. The tab
#      control keeps its frame under it. With the sshd back, Try again takes the
#      Blocker away, and the tab control and the rows have the frames they had
#      before.
#
# Jest proves that a new Banner lets touches through for 0.5 s
# (src/components/notice-layer.test.tsx).
#
#   bash e2e/notice-still.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
ad() { agent-device "$@" "${device[@]}"; }

fail() { echo "FAIL: $1"; ad snapshot -i 2>/dev/null; ad close >/dev/null 2>&1; exit 1; }

# The top and the bottom of the first node with each label in $@, as
# "label=top..bottom" items, sorted and joined with "|". A Banner is found by
# its id, notice-<kind>.
frames() {
  ad snapshot --json 2>/dev/null | python3 -I -c '
import json, sys
wanted, seen, out = sys.argv[1:], set(), []
for n in json.load(sys.stdin)["data"]["nodes"]:
    ident = n.get("identifier") or ""
    label, r = (ident if ident.startswith("notice-") else n.get("label")), n.get("rect")
    if label in wanted and label not in seen and r:
        seen.add(label)
        out.append("%s=%d..%d" % (label, round(r["y"]), round(r["y"] + r["height"])))
print("|".join(sorted(out)))
' "$@"
}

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
port=$(awk '/^Port /{print $2}' "$MUXIFY_E2E_ROOT/sshd_config")
stop_sshd() {
  local pid
  pid=$(cat "$MUXIFY_E2E_ROOT/sshd.pid") || fail "no sshd.pid in the sandbox"
  kill $(descendants "$pid") "$pid" 2>/dev/null
  wait_until 5 "the sandbox sshd to stop" gone "$pid" || fail "the sandbox sshd did not stop"
}
start_sshd() {
  /usr/sbin/sshd -f "$MUXIFY_E2E_ROOT/sshd_config" -E "$MUXIFY_E2E_ROOT/sshd.log" || fail "the sandbox sshd did not start again"
  wait_until 5 "the sandbox sshd on port $port" nc -z 127.0.0.1 "$port" || fail "the sandbox sshd does not answer on $port"
}

bash "$(dirname "$0")/topics-tab.sh" || exit 1
muxify topic new One --json >/dev/null || exit 1
muxify topic new Two --json >/dev/null || exit 1

echo "1/2  Logs page: a Note comes and goes"
ad close >/dev/null 2>&1
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'role=button label="Settings"' 45000 >/dev/null 2>&1 || fail "Home never showed Settings"
ad press 'role=button label="Settings"' >/dev/null 2>&1
ad wait 'label="Logs"' 8000 >/dev/null 2>&1 || fail "Settings has no Logs"
ad press 'label="Logs"' >/dev/null 2>&1
ad wait 'label="Current launch"' 8000 >/dev/null 2>&1 || fail "the Logs page has no Current launch"
ad press 'label="Current launch"' >/dev/null 2>&1
ad wait 'label="Copy log"' 8000 >/dev/null 2>&1 || fail "the launch has no Copy log"
ad wait stable 500 8000 >/dev/null 2>&1
ROWS=("All logs" "Current launch" "Copy log")
before=$(frames "${ROWS[@]}")
[ "$(tr '|' '\n' <<<"$before" | wc -l)" -eq 3 ] || fail "not every row of the launch is on screen: $before"
ad press 'label="Copy log"' >/dev/null 2>&1
ad wait 'id="notice-note"' 5000 >/dev/null 2>&1 || fail "Copy log showed no Note"
under=$(frames "${ROWS[@]}" notice-note)
grep -q 'notice-note=' <<<"$under" || fail "the Note left before its frames were read"
[ "$(tr '|' '\n' <<<"$under" | grep -v '^notice-note=' | paste -sd '|' -)" = "$before" ] \
  || fail "the rows moved when the Note came: before $before, with the Note $under"
echo "ok: the rows keep their frames under the Note ($before)"
ad wait absent 'id="notice-note"' 10000 >/dev/null 2>&1 || fail "the Note did not go"
after=$(frames "${ROWS[@]}")
[ "$after" = "$before" ] || fail "the rows moved when the Note went: before $before, after $after"
echo "ok: the rows keep their frames after the Note goes"

echo "2/2  Host Screen: a Blocker comes and goes"
ad close >/dev/null 2>&1
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'label="Host Dev Host"' 45000 >/dev/null 2>&1 || fail "Home never showed Dev Host"
ad press 'label="Host Dev Host"' >/dev/null 2>&1
ad wait 'label="Topic One"' 15000 >/dev/null 2>&1 || fail "the Host Screen never showed Topic One"
ad wait stable 500 8000 >/dev/null 2>&1
LAYOUT=("Host Screen view" "Topic One" "Topic Two")
before=$(frames "${LAYOUT[@]}")
[ "$(tr '|' '\n' <<<"$before" | wc -l)" -eq 3 ] || fail "no tab control or Topic rows on the Host Screen: $before"
control=$(tr '|' '\n' <<<"$before" | grep '^Host Screen view=')
stop_sshd
ad wait 'id="notice-blocker"' 30000 >/dev/null 2>&1 || fail "no Blocker after the sshd stopped"
ad wait stable 500 8000 >/dev/null 2>&1
# Under the Blocker the rows leave the accessibility tree; the tab control stays in it.
under=$(frames "Host Screen view" notice-blocker)
grep -q 'notice-blocker=' <<<"$under" || fail "the Blocker left before its frames were read"
grep -qF "$control" <<<"$under" || fail "the tab control moved under the Blocker: before $control, with the Blocker $under"
echo "ok: the tab control keeps its frame under the Blocker ($control)"
start_sshd
ad press 'label="Try again"' >/dev/null 2>&1
ad wait absent 'id="notice-blocker"' 20000 >/dev/null 2>&1 || fail "Try again did not take the Blocker away"
ad wait 'label="Topic One"' 15000 >/dev/null 2>&1 || fail "Topic One did not come back"
ad wait stable 500 8000 >/dev/null 2>&1
after=$(frames "${LAYOUT[@]}")
[ "$after" = "$before" ] || fail "the Host Screen moved when the Blocker went: before $before, after $after"
echo "ok: the tab control and the rows keep their frames after the Blocker goes"

ad close >/dev/null 2>&1
echo "PASS: a Banner never moves the content"
