#!/bin/bash
# e2e: drawing:slow-topic
# e2e proves: `e2e/lib/SlowTopic.swift` `src/components/connection-screen.tsx` `src/app/terminal.tsx` `src/components/home-host-feed.tsx` `src/hooks/use-host-entry.ts` `src/tmux/session-switch.ts` `src/tmux/attach-holder.ts`

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
set -uo pipefail

HERE=$(dirname "$0")
. "$HERE/wait.sh"
. "$HERE/host-screen.sh"
APP=dev.muxify.app
ROOT=${MUXIFY_E2E_ROOT:?}
deviceId=${MUXIFY_E2E_DEVICE:?}
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/slow-topic.failure}
pictures=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
ad() { agent-device "$@" --udid "$deviceId"; }
fail() { echo "FAIL: $1"; ad snapshot -i; ad close; exit 1; }
capture() {
  ad snapshot --json >"$shots/$1.json" || fail "no tree for $1"
  xcrun simctl io "$deviceId" screenshot "$shots/$1.png" || fail "no picture for $1"
}
# The Back button grows during the push. Take the baseline after it reaches its full size.
header_ready() {
  ad snapshot --json | python3 -c '
import json,sys
nodes=json.load(sys.stdin)["data"]["nodes"]
sys.exit(0 if any(n.get("identifier")=="BackButton" and abs(n["rect"]["width"]-44)<0.01 for n in nodes) else 1)'
}
baseline() {
  wait_until 4 "the open header" header_ready || fail "header still moving"
  capture "$1"
  (( $(now_ms) - start < 8000 )) || fail "no picture before the slow stage"
}
slow() {
  link_fault on connection.slow "{\"host\":\"e2e-dev\",\"waitMs\":$delay}" || fail "no slow connection"
}
tap() {
  start=$(now_ms)
  ad press "role=button label=\"Topic $1, on $2\"" >/dev/null || fail "no $1 on $2"
}
stage() {
  local elapsed
  ad wait "label=\"$2\"" "$3" >/dev/null || fail "missing $2"
  elapsed=$(( $(now_ms) - start ))
  echo "$1: $2 at $elapsed ms"
  (( elapsed >= $4 && elapsed < $4 + 5000 )) || fail "stage $1 at $elapsed ms from tap"
  capture "$1"
}

bash "$(dirname "$0")/topics-tab.sh" || exit 1
for title in One Two; do
  topic=$(muxify topic new "$title" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || fail "no Topic"
  mkdir -p "$ROOT/$title"
  muxify topic add-session "$ROOT/$title" --topic "$topic" --json >/dev/null || fail "no Session for $title"
done

python3 -I - "${MUXIFY_E2E_UI_STATE%/*}/muxify-records.json" <<'PY' || fail "could not set up two Hosts"
import json, sys
path = sys.argv[1]
records = json.load(open(path))
dev = records["hosts"][0]
records["hosts"] = [{**dev, "id": "e2e-dev"}, {**dev, "id": "e2e-mini", "displayName": "Mac mini"}]
json.dump(records, open(path, "w"))
PY
for delay in 3000 6000; do
  shots=$pictures/$delay
  mkdir -p "$shots" || fail "no evidence directory"
  echo "Dev Host takes $delay ms per reply"
  ad open "$APP" --platform ios --relaunch >/dev/null || fail "no Home"
  for name in "Dev Host" "Mac mini"; do
    for title in One Two; do
      ad wait "label=\"Topic $title, on $name\"" 25000 >/dev/null || fail "no $title on $name"
    done
  done
  ad wait stable 500 8000 >/dev/null
  capture before
  slow
  tap One "Dev Host"
  ad wait 'id="connection-screen"' 5000 >/dev/null || fail "missing first open"
  baseline connecting
  stage first "This is taking longer than usual." 12000 8000
  ad press 'role=button label="Go Home"' >/dev/null || fail "could not go Home during the open"
  ad wait absent 'id="header-title"' 4000 >/dev/null || fail "Terminal still on top"
  ad wait 'label="Dev Host is slow"' 4000 >/dev/null || fail "Home did not count the open"
  capture slow
  link_fault off connection.slow || fail "no recovery"
  ad wait 'id="hosts-title" label="Hosts"' 25000 >/dev/null || fail "Home stayed dim"
  ad wait stable 500 8000 >/dev/null
  capture recovered
  swift "$HERE/notice-still/appearance.swift" "$shots" open || fail "Home moved or dimmed the wrong Host"

  tap One "Mac mini"
  ad wait 'id="topic-title"' 20000 >/dev/null || fail "no Session on Mac mini"
  ad wait absent 'id="switch-loading"' 20000 >/dev/null || fail "Mac mini never opened"
  ad wait absent 'id="connection-screen"' 20000 >/dev/null || fail "Mac mini never connected"
  back_to_home
  slow
  # The delayed Host can still finish before 60 s. Hold tmux output to reach the last stage.
  link_fault on terminal.stops '{"host":"e2e-dev"}' || fail "could not hold tmux output"
  tap Two "Dev Host"
  ad wait 'id="switch-loading"' 6000 >/dev/null || fail "missing switch"
  ad wait 'id="topic-title" label="Two"' 5000 >/dev/null || fail "wrong destination"
  baseline switching
  stage longer "This is taking longer than usual." 12000 8000
  stage down "Dev Host does not answer. Trying again." 15000 18000
  stage needs "Still no answer. Check that Dev Host is on and that this phone is online." 50000 60000
  ad wait 'label="Try now"' 3000 >/dev/null || fail "missing Try now"
  ad press 'role=button label="Try now"' >/dev/null || fail "cannot retry"
  capture retry
  link_fault off terminal.stops || fail "no tmux reply"
  link_fault off connection.slow || fail "no recovery"
  ad wait absent 'id="switch-loading"' 30000 >/dev/null || fail "switch did not finish"
  ad wait absent 'id="switch-status"' 5000 >/dev/null || fail "status stayed"
  back_to_home
  if [ "$delay" = 6000 ]; then
    ad close >/dev/null
    ad open "$APP" --platform ios --relaunch >/dev/null || fail "no Home for sign-in"
    ad wait 'label="Topic One, on Dev Host"' 25000 >/dev/null || fail "no Topic for sign-in"
    link_fault on connection.sign-in-refused '{"host":"e2e-dev"}' || fail "no refusal"
    tap One "Dev Host"
    ad wait 'label="Dev Host did not accept the sign-in."' 7000 >/dev/null || fail "missing refusal"
    ad wait 'label="Edit Host"' 3000 >/dev/null || fail "missing Edit Host"
    wait_until 4 "the open header" header_ready || fail "header still moving"
    capture refused
    link_fault off connection.sign-in-refused || fail "could not clear refusal"
  fi
  cat "$HERE/lib/Screen.swift" "$HERE/lib/SlowTopic.swift" >"$ROOT/slow-topic.swift"
  swift "$ROOT/slow-topic.swift" "$shots" || fail "the opening picture changed"
  ad close >/dev/null
done
echo "PASS: both Topic opens and Home count from the tap with 3 s and 6 s replies"
