#!/bin/bash
# e2e: drawing:go-to
#
# Runs Go to and the bar at the bottom of the Host Screen against a sandboxed
# Muxify on this Mac, the dev Host (see e2e/sandbox.sh).
#
# The tab control shows below the navigation bar and takes a tap, also after
# Go to opened and closed: the rows come back right under it. While Go to has
# the keys, the navigation bar hides and the Go to list starts at the top.
#
# The bar shows only on the Host Screen, and only while no Topic card moves.
# It takes a tap again after the Terminal and a Topic Screen were on top of
# it. A pick of a Session Path makes a Session in no Topic there and opens it,
# and the running Session then takes the place of its Session Path.
#
# On a slow link (e2e/slow-launch.sh), the rows on screen stay while the Host
# reads the text typed, and a line above them says that Go to reads. Each
# open of Go to is a new search, with no rows until its answer.
#
# Go to opens at the top, also after a scroll down on the Board.
#
# The Go to field is on the Host Screen from its first frame, before the Topics
# come, so the page does not move when they come. A Go to typed into then reads
# when the Host is ready.
#
# Go to needs a muxify with the go-to capability. Put one first on
# the PATH:
#
#   PATH=<muxify checkout>/.build/debug:$PATH bash e2e/go-to.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app

fail() { echo "FAIL: $*"; agent-device snapshot -i; agent-device close >/dev/null 2>&1; exit 1; }

ROOT=$MUXIFY_E2E_ROOT
. "$(dirname "$0")/slow-launch.sh"
trap '[ -n "$RELAY" ] && kill $RELAY 2>/dev/null' EXIT

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

muxify go-to --help >/dev/null 2>&1 \
  || { echo "this muxify has no go-to: put a newer one first on the PATH"; exit 1; }

bash "$(dirname "$0")/topics-tab.sh" || exit 1
PROJECTS="$(cd "$MUXIFY_E2E_ROOT" && pwd -P)/projects"
mkdir -p "$PROJECTS/alpha" "$PROJECTS/gamma"
printf 'topics:\n  tags:\n    personal: {}\n    work: {}\nsessions:\n  paths:\n    - path: %s/*\n' "$PROJECTS" >"$MUXIFY_CONFIG"
muxify session-paths refresh >/dev/null || exit 1
id=$(muxify topic new One --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
muxify topic add-session "$PROJECTS/alpha" --topic "$id" --json >/dev/null || exit 1

# Whether the screen has a node labelled $1.
on_screen() { agent-device snapshot -i 2>/dev/null | grep -qF "\"$1\""; }
bar_on_screen() { on_screen "Go to" || on_screen "New"; }

# A tap on the Go to field gives it the keys. A tap within about a second of a
# push or a pop can be lost, so it waits that out first.
open_go_to() {
  sleep 1.5
  # A debug build's warning toast lies over the bar and takes the tap.
  agent-device react-native dismiss-overlay >/dev/null 2>&1
  agent-device press 'label="Go to"' >/dev/null 2>&1
  agent-device wait 'role=search' 8000 >/dev/null
  agent-device snapshot -i 2>/dev/null | grep -q 'search.*\[focused\]' || fail "a tap on Go to did not give it the keys ($1)"
}

back_to_host_screen() {
  agent-device press 'id="BackButton"' --settle >/dev/null
  agent-device wait 'label="Host Options"' 8000 >/dev/null || fail "Back did not return to the Host Screen"
}

device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
agent-device open "$APP" --platform ios "${device[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 45000 >/dev/null || fail "no Dev Host"
agent-device press 'label="Host Dev Host"' --settle >/dev/null
agent-device wait 'label="Topic One"' 15000 >/dev/null || fail "no Topics on the Host Screen"

echo "== The bar"
agent-device wait 'label="Go to"' 8000 >/dev/null || fail "no Go to field on the Host Screen"
on_screen "New" || fail "no ＋ on the Host Screen"
echo "ok: the Host Screen has Go to and ＋"

agent-device press 'label="Topic One"' --settle >/dev/null
agent-device wait absent 'label="Host Options"' 8000 >/dev/null || fail "the Topic Screen did not open"
sleep 1
bar_on_screen && fail "the bar shows on the Topic Screen"
back_to_host_screen
open_go_to "after the Topic Screen"
agent-device press 'role=button label="close"' --settle >/dev/null
echo "ok: the bar is not on the Topic Screen, and takes a tap after it"

echo "== The tab control and Go to"
# The top and the bottom of the first node labelled $1, $2…, as "label=top,bottom" lines.
rects() {
  agent-device snapshot --json 2>/dev/null | python3 -c '
import json, sys
wanted, seen = sys.argv[1:], set()
for n in json.load(sys.stdin)["data"]["nodes"]:
    label, r = n.get("label"), n.get("rect")
    if label in wanted and label not in seen and r:
        seen.add(label)
        print("%s=%d,%d" % (label, round(r["y"]), round(r["y"] + r["height"])))
' "$@"
}
# The top or the bottom ($2) of the node labelled $3 in the rects $1.
edge() { awk -F'[=,]' -v label="$3" -v which="$2" '$1 == label { print (which == "top" ? $2 : $3) }' <<<"$1"; }
LAYOUT=(Back "Host Screen view" "Unbenched" "Topic One")
first=$(rects "${LAYOUT[@]}")
bar=$(edge "$first" bottom Back)
control=$(edge "$first" top "Host Screen view")
under_control=$(edge "$first" bottom "Host Screen view")
first_row=$(edge "$first" top "Unbenched")
[ -n "$bar" ] && [ -n "$control" ] && [ -n "$first_row" ] || fail "no bar, tab control or Unbenched on the Host Screen: $first"
[ "$control" -ge "$bar" ] || fail "the tab control (top $control) is under the navigation bar (bottom $bar)"
[ "$first_row" -ge "$under_control" ] && [ "$((first_row - under_control))" -le 16 ] \
  || fail "Unbenched (top $first_row) is not right under the tab control (bottom $under_control)"
for k in 1 2 3; do
  open_go_to "time $k"
  on_screen "Back" && fail "the navigation bar shows while Go to has the keys (time $k)"
  agent-device wait 'label="Topic One"' 8000 >/dev/null || fail "no Topic One in Go to"
  go_to_top=$(edge "$(rects Topics)" top Topics)
  [ -n "$go_to_top" ] && [ "$go_to_top" -le "$bar" ] || fail "the Topics section starts at $go_to_top (time $k)"
  agent-device press 'role=button label="close"' --settle >/dev/null
  agent-device wait 'label="Host Screen view"' 5000 >/dev/null || fail "no tab control after Go to closed (time $k)"
  sleep 1
  now=$(rects "${LAYOUT[@]}")
  [ "$now" = "$first" ] || fail "after Go to closed (time $k), the layout is $(echo $now), not $(echo $first)"
done
agent-device press 'label="Sessions"' --settle >/dev/null
agent-device wait 'label="Session 0"' 5000 >/dev/null || fail "a tap on Sessions did not change the tab"
on_screen "Topic One" && fail "Topic One shows on the Sessions tab"
agent-device press 'label="Board"' --settle >/dev/null
agent-device wait 'label="Topic One"' 5000 >/dev/null || fail "a tap on Board did not change the tab"
echo "ok: the rows come back right under the tab control after Go to, and a tap changes the tab"

agent-device press 'label="Sessions"' --settle >/dev/null
agent-device wait 'label="Session 0"' 8000 >/dev/null || fail "no Session 0 on the Sessions tab"
agent-device press 'label="Session 0"' --settle >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "Session 0 did not open"
sleep 1
bar_on_screen && fail "the bar shows on the Terminal"
back_to_host_screen
open_go_to "after the Terminal"
agent-device press 'role=button label="close"' --settle >/dev/null
echo "ok: the bar is not on the Terminal, and takes a tap after it"

agent-device press 'label="Board"' --settle >/dev/null
agent-device wait 'role=button label="Topic One"' 8000 >/dev/null || fail "the Board did not show Topic One"
agent-device longpress 'label="Topic One"' 1000 --settle >/dev/null
agent-device press 'role=button label="Move"' --settle >/dev/null || fail "no Move in the menu of One"
agent-device press 'role=button label="Move…"' --settle >/dev/null || fail "no Move… in the Move menu of One"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of One did not start"
bar_on_screen && fail "the bar shows while One moves"
agent-device press 'label="Cancel Move"' --settle >/dev/null
agent-device wait 'label="Go to"' 5000 >/dev/null || fail "the bar did not come back after Cancel"
echo "ok: the bar goes away while a Topic card moves"

agent-device press 'id="BackButton"' --settle >/dev/null
agent-device wait 'label="Host Dev Host"' 8000 >/dev/null || fail "Back did not return to the Hosts"
sleep 1
bar_on_screen && fail "the bar shows on the Hosts"
echo "ok: the bar is not on the Hosts"

echo "== Go to"
agent-device press 'label="Host Dev Host"' --settle >/dev/null
agent-device wait 'label="Host Options"' 15000 >/dev/null || fail "no Host Screen"
open_go_to "on the Host Screen"
agent-device wait "label=\"Folder $PROJECTS/gamma\"" 8000 >/dev/null || fail "no gamma in the Go to list"
on_screen "Folder $PROJECTS/alpha" || fail "no alpha in the Go to list"
on_screen "Session alpha/one" || fail "no running Session alpha/one in the Go to list"
on_screen "Host Screen view" && fail "the tab shows under the Go to list"
echo "ok: the Go to list stands in place of the tab"

agent-device type gam >/dev/null 2>&1
agent-device wait absent "label=\"Folder $PROJECTS/alpha\"" 5000 >/dev/null || fail "gam did not filter out alpha"
on_screen "Folder $PROJECTS/gamma" || fail "gam filtered out gamma"
echo "ok: the text filters the list"

sessions_at_gamma() { tmux list-sessions -F '#{session_name} #{session_path}' | awk -v dir="$PROJECTS/gamma" '$2 == dir { print $1 }'; }
agent-device press "label=\"Folder $PROJECTS/gamma\"" --settle >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "the pick of gamma opened no Session"
[ "$(sessions_at_gamma)" = gamma ] || fail "the Sessions at gamma are '$(sessions_at_gamma)', not 'gamma'"
muxify environment show --json | python3 -c 'import json, sys; e = json.load(sys.stdin); sys.exit(not any(s["name"] == "gamma" and s["topic"] is None for s in e["sessions"]))' \
  || fail "gamma is in a Topic"
agent-device wait 'label="gamma"' 5000 >/dev/null || fail "the Terminal does not show gamma"
echo "ok: a pick of a path makes a Session in no Topic there and opens it"

back_to_host_screen
open_go_to "after the pick"
agent-device type gam >/dev/null 2>&1
agent-device wait 'label="Session gamma"' 5000 >/dev/null || fail "no running Session gamma on the second search"
on_screen "Folder $PROJECTS/gamma" && fail "Go to still shows the Session Path for gamma"
agent-device press 'label="Session gamma"' --settle >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "the second pick of gamma opened no Session"
[ "$(sessions_at_gamma)" = gamma ] || fail "the second pick made a Session"
echo "ok: the running Session takes the place of its Session Path"

# Both Session names match the same query with the same score. The first
# comparison checks their order on the phone. Picking the lower one must also
# change their order for a reader on the Mac.
mkdir -p "$PROJECTS/rank-m" || exit 1
muxify session-paths refresh >/dev/null || exit 1
for name in rank-a rank-z; do tmux new-session -d -s "$name" || exit 1; done
ranked_rows() {
  muxify go-to --query rank --current-session gamma --json | python3 -c '
import json, sys
for section in json.load(sys.stdin)["sections"]:
    for row in section["rows"]:
        target = row["target"]
        if "session" in target:
            print("Session " + target["session"]["name"])
        else:
            print("Folder " + target["session_path"]["directory"])'
}
before=$(ranked_rows) || fail "the Host CLI could not rank the two Sessions"
[ "$(wc -l <<<"$before" | tr -d ' ')" = 3 ] || fail "expected two Sessions and a Session Path, got $before"
back_to_host_screen
open_go_to "to compare the order"
agent-device type rank >/dev/null
agent-device wait 'label="Session rank-z"' 8000 >/dev/null || fail "the phone did not list rank-z"
actual=$(agent-device snapshot --json | python3 -c '
import json, sys
rows = [n for n in json.load(sys.stdin)["data"]["nodes"] if (n.get("label") or "").startswith(("Session ", "Folder "))]
for row in sorted(rows, key=lambda n: n["rect"]["y"]):
    print(row["label"])') || fail "could not read the Go to rows"
[ "$actual" = "$before" ] || fail "Go to shows $actual. The Host CLI lists $before"
picked=$(grep '^Session ' <<<"$before" | tail -1)
agent-device press "label=\"$picked\"" --settle >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "the lower ranked Session did not open"
for _ in {1..20}; do
  after=$(ranked_rows) || exit 1
  [ "$(grep '^Session ' <<<"$after" | head -1)" = "$picked" ] && break
  sleep 0.25
done
[ "$(grep '^Session ' <<<"$after" | head -1)" = "$picked" ] || fail "the phone visit did not move $picked up on the Host"
echo "ok: the phone shows the Host order, and a visit on the phone moves $picked above the other Session on the Host"

echo "== Go to on a slow link"
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
MUXIFY_E2E_SLOW_LINK_SECONDS=0 slow_link
agent-device open "$APP" --platform ios "${device[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 45000 >/dev/null || fail "no Dev Host after the relaunch"
agent-device press 'label="Host Dev Host"' --settle >/dev/null
agent-device wait 'label="Host Options"' 15000 >/dev/null || fail "no Host Screen over the slow link"
open_go_to "over the slow link"
agent-device wait "label=\"Folder $PROJECTS/alpha\"" 15000 >/dev/null || fail "no alpha in the Go to list over the slow link"
slow_each
agent-device type gam >/dev/null 2>&1
shown=$(agent-device snapshot -i 2>/dev/null)
grep -qF '"Reading Go to"' <<<"$shown" || fail "no Reading Go to line while the Host reads gam"
grep -qF "\"Folder $PROJECTS/alpha\"" <<<"$shown" || fail "the rows went while the Host reads gam"
grep -qF '"Nothing matches."' <<<"$shown" && fail "Go to says Nothing matches while the Host reads gam"
agent-device wait absent "label=\"Folder $PROJECTS/alpha\"" 20000 >/dev/null || fail "the answer to gam never came over the slow link"
on_screen "Reading Go to" && fail "the Reading Go to line stays after the answer"
fast_each
echo "ok: on a slow link the rows stay and Go to says it reads, until the answer replaces them"

# Each open of Go to is a new search: the rows of the last search do not show.
agent-device press 'role=button label="close"' --settle >/dev/null
slow_each
open_go_to "a second time over the slow link"
agent-device wait 'label="Reading Go to"' 5000 >/dev/null || fail "no Reading Go to line when Go to opens again"
on_screen "Topic One" && fail "Go to opened again with the rows of the last search"
agent-device wait 'label="Topic One"' 20000 >/dev/null || fail "the answer to the new search never came over the slow link"
fast_each
echo "ok: each open of Go to is a new search, with no rows until its answer"

echo "== Go to after a scroll"
# Enough Topics that the Board scrolls, and enough folders that the Go to list
# is longer than the Board's scroll offset. Go to opens at the top, not at the
# Board's offset. A new visit to the Host Screen reads the new folders.
agent-device press 'role=button label="close"' --settle >/dev/null
for i in $(seq 60); do mkdir -p "$PROJECTS/folder-$i"; done
muxify session-paths refresh >/dev/null || fail "could not refresh the Session Paths"
for i in $(seq 30); do muxify topic new "Fill $i" --json >/dev/null || fail "could not make Topic Fill $i"; done
agent-device press 'id="BackButton"' --settle >/dev/null
agent-device wait 'label="Host Dev Host"' 8000 >/dev/null || fail "Back did not return to the Hosts"
agent-device press 'label="Host Dev Host"' --settle >/dev/null
agent-device wait 'label="Host Options"' 15000 >/dev/null || fail "no Host Screen after the new Topics"
agent-device press 'label="Board"' --settle >/dev/null
agent-device wait 'label="Topic Fill 1"' 15000 >/dev/null || fail "no Fill Topics on the Board"
sleep 2
agent-device scroll bottom --settle >/dev/null
on_screen "Topic One" && fail "the Board did not scroll down"
open_go_to "after a scroll down on the Board"
agent-device wait 'label="Topic One"' 8000 >/dev/null || fail "no Topic One, the first row of Go to: the list is cut at the top"
shown=$(rects Topics)
top=$(edge "$shown" top Topics)
[ -n "$top" ] && [ "$top" -le "$bar" ] \
  || fail "the Go to list is cut at the top after a scroll down on the Board: '$shown'"
agent-device press 'role=button label="close"' --settle >/dev/null
echo "ok: Go to opens at the top after a scroll down on the Board"

echo "== The Go to field before the Host is ready"
# Every chunk on the link waits, so the Host Screen shows long before its
# Topics. The field is there from its first frame, and a Go to typed into then
# reads once the Host is ready.
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
slow_each
agent-device open "$APP" --platform ios "${device[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 45000 >/dev/null || fail "no Dev Host after the relaunch"
agent-device press 'label="Host Dev Host"' >/dev/null
agent-device wait 'label="Host Options"' 15000 >/dev/null || fail "no Host Screen over the slow link"
snapshot=$(agent-device snapshot -i 2>/dev/null)
grep -qF '"Topic One"' <<<"$snapshot" && fail "the Topics came with the Host Screen: the link is too fast for this step"
grep -qF '"Go to"' <<<"$snapshot" || fail "the Go to field is not there before the Topics: $snapshot"
open_go_to "before the Host is ready"
agent-device type alp >/dev/null 2>&1
fast_each
agent-device wait "label=\"Folder $PROJECTS/alpha\"" 30000 >/dev/null || fail "the Go to typed before the Host was ready never read"
agent-device press 'role=button label="close"' --settle >/dev/null
echo "ok: the Go to field is there before the Topics, and a Go to typed then reads when the Host is ready"

agent-device close >/dev/null 2>&1
echo "PASS"
