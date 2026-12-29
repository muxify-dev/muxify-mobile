#!/bin/bash
# e2e: drawing:notice-still
# e2e proves: `src/components/notice-layer.tsx` `src/components/banner.tsx` `src/app/logs.tsx` `src/app/log.tsx` `src/app/index.tsx` `src/components/home-sessions.tsx` `src/components/home-list-parts.tsx` `src/domain/host-header.ts` `src/components/host-screen-row-view.tsx` `src/domain/host-status.ts` `src/components/home-hosts-menu.tsx`
#
# A Banner floats over the content and never moves it (ADR 0071). A row under
# the finger keeps its frame when a Banner comes and when it goes. Runs against
# a sandboxed Muxify on this Mac (see e2e/sandbox.sh).
#
#   1  A Log's page: a tap on Copy log in the bar shows the Note "Log
#      copied". The bar and the top of the page keep their frames while the
#      Note shows and after it goes.
#   2  Home keeps the frames of four cards, including while one or both Hosts
#      cannot answer. Check the stage words, colour and which rows dim.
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

ROOT=${MUXIFY_E2E_ROOT:?}
deviceId=${MUXIFY_E2E_DEVICE:?}
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/notice-still.failure}
shots=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$shots" || fail "no folder for pictures"
capture() {
  ad snapshot --json >"$shots/$1.json" || fail "no tree for $1"
  xcrun simctl io "$deviceId" screenshot "$shots/$1.png" || fail "no picture for $1"
}
stage() {
  ad wait "label=\"$2\"" "$3" >/dev/null 2>&1 || fail "missing $2"
  capture "$1"
}

bash "$(dirname "$0")/topics-tab.sh" || exit 1
for title in One Two; do
  topic=$(muxify topic new "$title" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || fail "no Topic"
  mkdir -p "$ROOT/$title"
  muxify topic add-session "$ROOT/$title" --topic "$topic" --json >/dev/null || fail "no Session for $title"
done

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
# Back and the title are in the bar; the note under it is the top of the
# page, where the Note floats. Copy log is not measured: it is a glass button
# of the bar, which grows and shrinks for a moment after the press.
ROWS=("Back" "Current launch" "Newest entries first. A copy keeps the order in which they happened.")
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
xcrun simctl terminate "$deviceId" "$APP" >/dev/null 2>&1
python3 -I - "${MUXIFY_E2E_UI_STATE%/*}/muxify-records.json" <<'PY' || fail "could not set up two Hosts"
import json, sys
path = sys.argv[1]
records = json.load(open(path))
dev = records["hosts"][0]
records["hosts"] = [{**dev, "id": "e2e-dev"}, {**dev, "id": "e2e-mini", "displayName": "Mac mini"}]
json.dump(records, open(path, "w"))
PY
ad open "$APP" --platform ios --relaunch >/dev/null 2>&1 || fail "no Home"
for name in "Dev Host" "Mac mini"; do
  for title in One Two; do
    ad wait "label=\"Topic $title, on $name\"" 25000 >/dev/null 2>&1 || fail "no $title on $name"
  done
done
ad wait stable 500 8000 >/dev/null 2>&1
capture before
link_fault on connection.drops '{"host":"e2e-dev","downMs":"until-end"}' || fail "could not drop Dev Host"
capture quiet
stage slow "Dev Host is slow" 30000
stage down "Dev Host not answering" 25000
stage needs "No answer · Try now" 60000
# Keep Trying now on screen long enough to check its colour and position.
link_fault on connection.slow '{"host":"e2e-dev","waitMs":3000}' || fail "could not delay the next attempt"
link_fault off connection.drops || fail "could not restore Dev Host"
ad press 'label="No answer · Try now"' >/dev/null 2>&1 || fail "could not try now"
stage trying "Trying now…" 8000
link_fault off connection.slow || fail "could not end the delay"
ad wait 'id="hosts-title" label="Hosts"' 30000 >/dev/null 2>&1 || fail "the status stayed after recovery"
ad wait stable 500 8000 >/dev/null 2>&1
capture recovered

# Both Hosts share one line. The four dim cards show which Hosts need a retry.
link_fault on connection.drops '{"downMs":"until-end"}' || fail "could not drop both Hosts"
ad wait 'label="No answer · Try now"' 85000 >/dev/null || fail "no shared retry"
ad wait stable 500 8000 >/dev/null || fail "the rows did not settle"
capture both
link_fault off connection.drops || fail "could not restore the Hosts"
ad press 'label="No answer · Try now"' >/dev/null || fail "could not retry both Hosts"
ad wait 'id="hosts-title" label="Hosts"' 30000 >/dev/null || fail "both Hosts did not recover"
ad wait stable 500 8000 >/dev/null || fail "the rows did not settle after recovery"
capture restored
swift "$(dirname "$0")/notice-still/appearance.swift" "$shots" || fail "Home did not match the stages"
ad close >/dev/null 2>&1
echo "PASS: Home kept the rows still. Pictures in $shots"
