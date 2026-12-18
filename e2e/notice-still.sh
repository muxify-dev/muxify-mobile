#!/bin/bash
# e2e: drawing:notice-still
# e2e proves: `src/components/notice-layer.tsx` `src/components/banner.tsx` `src/app/logs.tsx` `src/app/index.tsx` `src/components/home-host-section.tsx` `src/components/home-list-parts.tsx` `src/domain/host-header.ts`
#
# A Banner floats over the content and never moves it (ADR 0071). A row under
# the finger keeps its frame when a Banner comes and when it goes. Runs against
# a sandboxed Muxify on this Mac (see e2e/sandbox.sh).
#
#   1  Logs page: a tap on Copy log shows the Note "Log copied". Copy log and
#      the rows around it keep their frames while the Note shows and after it
#      goes.
#   2  Home: with the sandbox sshd stopped, the strip line says the problem
#      with a Try again, and no Blocker shows. The view control keeps its
#      frame, and the rows go down together by the strip line. With the sshd back, Try again takes the problem away,
#      and the view control and the rows have the frames they had before.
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

echo "2/2  Home: a Host Problem comes and goes"
ad close >/dev/null 2>&1
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1
ad wait 'label="Home view"' 45000 >/dev/null 2>&1 || fail "Home never showed Dev Host"
ad wait 'label="Topic One"' 15000 >/dev/null 2>&1 || fail "Home never showed Topic One"
ad wait stable 500 8000 >/dev/null 2>&1
LAYOUT=("Home view" "Topic One" "Topic Two")
before=$(frames "${LAYOUT[@]}")
[ "$(tr '|' '\n' <<<"$before" | wc -l)" -eq 3 ] || fail "no view control or Topic rows on Home: $before"
stop_sshd
# Home has no Blocker for a Host Problem: its header says it, with Try again, and the rows stay, dimmed.
ad wait 'label="Try Dev Host again"' 30000 >/dev/null 2>&1 || fail "no Try Dev Host again in the header after the sshd stopped"
ad is exists 'id="notice-blocker"' >/dev/null 2>&1 && fail "a Blocker shows over Home under a Host Problem"
ad wait stable 500 8000 >/dev/null 2>&1
# The strip line is a row at the top of the list (ADR 0082): the view control keeps its frame,
# and the rows go down together by the height of the line, with the gaps between them as before.
under=$(frames "${LAYOUT[@]}")
shifts() { python3 -I -c '
import sys
a = dict(x.split("=") for x in sys.argv[1].split("|"))
b = dict(x.split("=") for x in sys.argv[2].split("|"))
top = lambda d, k: int(d[k].split("..")[0])
print(top(b, "Home view") - top(a, "Home view"), top(b, "Topic One") - top(a, "Topic One"), top(b, "Topic Two") - top(a, "Topic Two"))' "$1" "$2"; }
read -r control_shift one_shift two_shift <<<"$(shifts "$before" "$under")"
[ "$control_shift" -eq 0 ] || fail "the view control moved when the Host Problem came: before $before, with the problem $under"
[ "$one_shift" -eq "$two_shift" ] && [ "$one_shift" -gt 0 ] && [ "$one_shift" -le 48 ] || fail "the rows did not go down together by one strip line: before $before, with the problem $under"
echo "ok: the view control keeps its frame, the rows go down by one strip line ($before -> $under)"
start_sshd
ad press 'label="Try Dev Host again"' >/dev/null 2>&1
ad wait absent 'label="Try Dev Host again"' 20000 >/dev/null 2>&1 || fail "Try again did not take the Host Problem away"
ad wait stable 500 8000 >/dev/null 2>&1
after=$(frames "${LAYOUT[@]}")
[ "$after" = "$before" ] || fail "Home moved when the Host Problem went: before $before, after $after"
echo "ok: the view control and the rows keep their frames after the Host Problem goes"

ad close >/dev/null 2>&1
echo "PASS: a Banner never moves the content"
