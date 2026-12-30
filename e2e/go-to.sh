#!/bin/bash
# e2e: drawing:go-to
# e2e proves: `src/app/go-to.tsx` `src/app/index.tsx` `src/components/go-to-list.tsx` `src/components/go-to-rows.tsx` `src/components/host-go-to-list.tsx` `src/domain/go-to.ts` `src/hooks/use-go-to*.ts` `src/hooks/use-row-budget.ts` `src/topics/go-to-answer.ts` `src/topics/session-paths.ts` `src/topics/host-session-paths.ts` `src/components/home-sessions.tsx` `src/components/home-go-to.tsx` `src/domain/home-go-to.ts` `src/lib/shell-word.ts` `e2e/host-screen.sh` `e2e/topics-tab.sh` `src/components/safe-area-padding.ts` `modules/safe-area-padding/*` `modules/safe-area-padding/ios/*`
#
# Runs Go to and the bar at the bottom of Home against a sandboxed Muxify on
# this Mac, the dev Host (see e2e/sandbox.sh). Home has the Cancel of a move,
# in the header of the Host's section. Go to on Home lists the Dev Host's rows
# under its name (ADR 0077).
#
# The view control shows below the navigation bar and takes a tap, also after
# Go to opened and closed: the Host's header comes back right under it. While
# Go to has the keys, the navigation bar hides and the Go to list starts at
# the top.
#
# The bar takes a tap again after a Topic Screen was on top of it. A pick of a
# Session Path makes a Session in no Topic there and opens it.
#
# Go to opens at the top, also after a scroll down on the Board.
#
# Paste Path in the Go to sheet over the Terminal Screen types a folder at the
# prompt of the active Pane, and presses no Return. Jest proves the menu of
# each row kind, Copy Path, the quoting and the Chat View's Draft
# (src/components/host-go-to-list.test.tsx, src/hooks/use-terminal-actions.test.tsx).
#
# Jest proves the bar's items, the filter, the
# running Session that replaces its Session Path, and the Go to field before the
# Topics come (src/components/home-go-to.test.tsx, "the bar at the bottom").
#
# Go to needs a muxify with the go-to capability. Put one first on
# the PATH:
#
#   PATH=<muxify checkout>/.build/debug:$PATH bash e2e/go-to.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"
. "$(dirname "$0")/lib/grip.sh"

APP=dev.muxify.app

fail() { echo "FAIL: $*"; agent-device snapshot -i; agent-device close >/dev/null 2>&1; exit 1; }

ROOT=$MUXIFY_E2E_ROOT

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

muxify go-to --help >/dev/null 2>&1 \
  || { echo "this muxify has no go-to: put a newer one first on the PATH"; exit 1; }

bash "$(dirname "$0")/topics-tab.sh" || exit 1
PROJECTS="$(cd "$MUXIFY_E2E_ROOT" && pwd -P)/projects"
mkdir -p "$PROJECTS/alpha" "$PROJECTS/gamma" "$PROJECTS/delta"
printf 'sessions:\n  paths:\n    - path: %s/*\n' "$PROJECTS" >"$MUXIFY_CONFIG"
muxify session-paths refresh >/dev/null || exit 1
id=$(muxify topic new One --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
muxify topic add-session "$PROJECTS/alpha" --topic "$id" --json >/dev/null || exit 1

# Whether the screen has a node labelled $1.
on_screen() { agent-device snapshot -i 2>/dev/null | grep -qF "\"$1\""; }
bar_on_screen() { on_screen "Go to" || on_screen "New"; }

device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
agent-device open "$APP" --platform ios "${device[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 45000 >/dev/null || fail "no Dev Host on Home"
agent-device wait 'label="Topic One"' 15000 >/dev/null || fail "no Topics on Home"
bar_on_screen || fail "no bar on Home"

echo "== The bar"
agent-device press 'role=button label="Topic One"' >/dev/null
agent-device wait 'id="header-title"' 8000 >/dev/null || fail "the Topic Screen did not open"
# Home stays in the tree until the push ends.
agent-device wait stable 500 8000 >/dev/null 2>&1
bar_on_screen && fail "the bar shows on the Topic Screen"
back_to_home
open_go_to "after the Topic Screen"
agent-device press 'role=button label="close"' --settle >/dev/null
agent-device wait 'label="Home view"' 5000 >/dev/null || fail "no view control after Go to closed (after the Topic Screen)"
echo "ok: the bar is not on the Topic Screen, and takes a tap after it"

echo "== The view control and Go to"
# The top and the bottom of the least tall node labelled $1, $2…, as "label=top,bottom"
# lines, and of the navigation bar as "bar=top,bottom". When agent-device reads
# the tree through XCTest, a container as tall as the screen can have the label
# of a node in it: the least tall node is the node itself. The bar is found by
# its type for the same reason.
rects() {
  agent-device snapshot --json 2>/dev/null | python3 -c '
import json, sys
found = {}
for n in json.load(sys.stdin)["data"]["nodes"]:
    label, r = ("bar" if n.get("type") == "NavigationBar" else n.get("label")), n.get("rect")
    if label in sys.argv[1:] and r and (label not in found or r["height"] < found[label]["height"]):
        found[label] = r
for label, r in found.items():
    print("%s=%d,%d" % (label, round(r["y"]), round(r["y"] + r["height"])))
' "$@"
}
# The top or the bottom ($2) of the node labelled $3 in the rects $1.
edge() { awk -F'[=,]' -v label="$3" -v which="$2" '$1 == label { print (which == "top" ? $2 : $3) }' <<<"$1"; }
LAYOUT=(bar "Home view" Unbenched "Topic One")
# While Home moves, the tree gives the view control and the header the height of the screen, from y 0.
home_still() { [ "$(edge "$(rects "Home view")" top "Home view")" -gt 0 ] 2>/dev/null; }
agent-device wait stable 500 8000 >/dev/null 2>&1
wait_until 10 "Home to stand still" home_still || fail "Home did not stand still: $(rects "${LAYOUT[@]}")"
first=$(rects "${LAYOUT[@]}")
layout_is_first() { [ "$(rects "${LAYOUT[@]}")" = "$first" ]; }
bar=$(edge "$first" bottom bar)
control=$(edge "$first" top "Home view")
under_control=$(edge "$first" bottom "Home view")
title=$(edge "$first" top Unbenched)
under_title=$(edge "$first" bottom Unbenched)
first_row=$(edge "$first" top "Topic One")
[ -n "$bar" ] && [ -n "$control" ] && [ -n "$title" ] && [ -n "$first_row" ] || fail "no bar, view control, group title or first card on Home: $first"
[ "$control" -ge "$bar" ] || fail "the view control (top $control) is under the navigation bar (bottom $bar)"
# No gap is as tall as a row (44 pt), so nothing that left the list kept its place.
[ "$title" -ge "$under_control" ] && [ "$((title - under_control))" -lt 44 ] \
  || fail "the group title (top $title) is not right under the view control (bottom $under_control)"
[ "$first_row" -ge "$under_title" ] && [ "$((first_row - under_title))" -lt 44 ] \
  || fail "the first card (top $first_row) is not right under the group title (bottom $under_title)"
for k in 1 2; do
  open_go_to "time $k"
  on_screen "Back" && fail "the navigation bar shows while Go to has the keys (time $k)"
  agent-device wait 'label="Topic One"' 8000 >/dev/null || fail "no Topic One in Go to"
  go_to_top=$(edge "$(rects "Go to on Dev Host")" top "Go to on Dev Host")
  [ -n "$go_to_top" ] && [ "$go_to_top" -le "$bar" ] || fail "the Dev Host group starts at $go_to_top (time $k)"
  agent-device press 'role=button label="close"' >/dev/null
  agent-device wait 'label="Home view"' 5000 >/dev/null || fail "no view control after Go to closed (time $k)"
  wait_until 10 "the layout from before Go to" layout_is_first \
    || fail "after Go to closed (time $k), the layout is $(echo $(rects "${LAYOUT[@]}")), not $(echo $first)"
done
agent-device press 'label="Sessions"' >/dev/null
agent-device wait 'label="Session 0"' 5000 >/dev/null || fail "a tap on Sessions did not change the view"
on_screen "Topic One" && fail "Topic One shows in the Sessions view"
agent-device press 'label="Board"' >/dev/null
agent-device wait 'role=button label="Topic One"' 8000 >/dev/null || fail "the Board did not show Topic One"
echo "ok: the Host's header comes back right under the view control after Go to, and a tap changes the view"

echo "== Cancel Move on Home"
# A move on Home shows its Cancel in the header of the Host's section.
agent-device wait 'role=button label="Topic One"' 8000 >/dev/null || fail "Home did not show Topic One"
agent-device longpress 'role=button label="Topic One"' 1000 --settle >/dev/null
agent-device press 'role=button label="Move…"' >/dev/null || fail "no Move… in the menu of One on Home"
agent-device wait 'label="Cancel Move"' 5000 >/dev/null || fail "the move of One did not start on Home"
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Cancel Move"' >/dev/null
agent-device wait absent 'label="Cancel Move"' 5000 >/dev/null || fail "Cancel Move did not end the move on Home"
echo "ok: a move on Home has its Cancel Move in the header, and Cancel ends it"

echo "== Go to"
open_go_to "on Home"
agent-device wait 'label="Go to on Dev Host"' 8000 >/dev/null || fail "no Dev Host group in Go to on Home"
# The group's header puts the last rows under the bar, so the folder is typed, as a user finds one.
agent-device type gamma >/dev/null
agent-device wait "label=\"Folder $PROJECTS/gamma\"" 8000 >/dev/null || fail "no gamma in the Go to list on Home"

sessions_at_gamma() { tmux list-sessions -F '#{session_name} #{session_path}' | awk -v dir="$PROJECTS/gamma" '$2 == dir { print $1 }'; }
agent-device press "label=\"Folder $PROJECTS/gamma\"" >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "the pick of gamma opened no Session"
[ "$(sessions_at_gamma)" = gamma ] || fail "the Sessions at gamma are '$(sessions_at_gamma)', not 'gamma'"
muxify environment show --json | python3 -c 'import json, sys; e = json.load(sys.stdin); sys.exit(not any(s["name"] == "gamma" and s["topic"] is None for s in e["sessions"]))' \
  || fail "gamma is in a Topic"
agent-device wait 'label="gamma"' 5000 >/dev/null || fail "the Terminal does not show gamma"
echo "ok: Go to on Home lists the Dev Host's rows, and a pick of a path makes a Session in no Topic there and opens it"

echo "== Paste Path"
muxify go-to --query delta --json | grep -q '"path"' \
  || { echo "this muxify sends no path in its Go to rows: put a newer one first on the PATH"; exit 1; }
# The last line of gamma's Pane, with its wrapped lines joined: the prompt, and what is typed at it.
prompt_line() { tmux capture-pane -p -J -t gamma: | grep -v '^[[:space:]]*$' | tail -1; }
path_at_prompt() { [[ "$(prompt_line)" == *"$PROJECTS/delta" ]]; }
# The Grip's 11 o'clock slot is Go to in the default settings.
agent-device wait stable 500 8000 >/dev/null 2>&1
grip_slot_11
agent-device wait 'label="Go to field"' 10000 >/dev/null || fail "the Grip's Go to did not open the Go to sheet"
agent-device type delta >/dev/null
agent-device wait "label=\"Folder $PROJECTS/delta\"" 8000 >/dev/null || fail "no delta in the Go to sheet"
agent-device longpress "label=\"Folder $PROJECTS/delta\"" 1000 --settle >/dev/null
agent-device wait 'role=button label="Paste Path"' 5000 >/dev/null || fail "no Paste Path in the menu of delta over the Terminal Screen"
agent-device press 'role=button label="Paste Path"' >/dev/null
agent-device wait absent 'label="Go to field"' 10000 >/dev/null || fail "Paste Path did not close the Go to sheet"
# A Return after the path would run it and leave a new prompt as the last line.
wait_until 10 "delta at gamma's prompt" path_at_prompt || fail "the last line of gamma is '$(prompt_line)', not the prompt with $PROJECTS/delta"
echo "ok: Paste Path in the Go to sheet over the Terminal Screen types the folder at the prompt, and presses no Return"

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
back_to_home
open_go_to "to compare the order"
agent-device type rank >/dev/null
agent-device wait 'label="Session rank-z"' 8000 >/dev/null || fail "the phone did not list rank-z"
# The XCTest snapshot gives a row's label to more than one node, so each row is
# read once, at its top node.
actual=$(agent-device snapshot --json | python3 -c '
import json, sys
rows = [n for n in json.load(sys.stdin)["data"]["nodes"] if (n.get("label") or "").startswith(("Session ", "Folder "))]
seen = []
for row in sorted(rows, key=lambda n: n["rect"]["y"]):
    if row["label"] not in seen:
        seen.append(row["label"])
print("\n".join(seen))') || fail "could not read the Go to rows"
[ "$actual" = "$before" ] || fail "Go to shows $actual. The Host CLI lists $before"
picked=$(grep '^Session ' <<<"$before" | tail -1)
agent-device press "label=\"$picked\"" >/dev/null
agent-device wait 'id="pane-command"' 20000 >/dev/null || fail "the lower ranked Session did not open"
picked_first() { [ "$(ranked_rows | grep '^Session ' | head -1)" = "$picked" ]; }
wait_until 5 "$picked first on the Host" picked_first || fail "the phone visit did not move $picked up on the Host"
echo "ok: the phone shows the Host order, and a visit on the phone moves $picked above the other Session on the Host"

back_to_home

echo "== Go to after a scroll"
# Enough Topics that the Board scrolls, and enough folders that the Go to list
# is longer than the Board's scroll offset. Go to opens at the top, not at the
# Board's offset. Each open of Go to reads the new folders.
mkdir -p "$PROJECTS"/folder-{1..60}
muxify session-paths refresh >/dev/null || fail "could not refresh the Session Paths"
for i in $(seq 30); do muxify topic new "Fill $i" --json >/dev/null || fail "could not make Topic Fill $i"; done
agent-device wait stable 500 8000 >/dev/null 2>&1
# The new Topics move the rows on screen, so they wait behind Show (ADR 0083, 0088).
wait_until 8 "Show for the new Topics" press_show
agent-device wait 'label="Topic Fill 1"' 15000 >/dev/null || fail "no Fill Topics on the Board"
# A scroll on a Board that still fills or moves stops short of its end.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device scroll bottom --settle >/dev/null
on_screen "Topic One" && fail "the Board did not scroll down"
open_go_to "after a scroll down on the Board"
agent-device wait 'label="Topic One"' 8000 >/dev/null || fail "no Topic One, the first row of Go to: the list is cut at the top"
shown=$(rects "Go to on Dev Host")
top=$(edge "$shown" top "Go to on Dev Host")
[ -n "$top" ] && [ "$top" -le "$bar" ] \
  || fail "the Go to list is cut at the top after a scroll down on the Board: '$shown'"
agent-device press 'role=button label="close"' --settle >/dev/null
echo "ok: Go to opens at the top after a scroll down on the Board"

agent-device close >/dev/null 2>&1
echo "== Go to on a slow link"
. "$(dirname "$0")/slow-launch.sh"
trap '[ -z "$RELAY" ] || kill "$RELAY" 2>/dev/null' EXIT
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:?}}
xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1
DATA=$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents
if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then slow_link; fi
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/go-to.failure}
SHOTS=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$SHOTS" || exit 1
capture() {
  agent-device snapshot --json >"$SHOTS/$1.json" || fail "no tree for $1"
  xcrun simctl io "$DEVICE" screenshot "$SHOTS/$1.png" || fail "no picture for $1"
}
agent-device open "$APP" --platform ios "${device[@]}" --relaunch >/dev/null || fail "open"
agent-device wait 'label="Home view"' 45000 >/dev/null || fail "Home did not open"
open_go_to "before the Host stops answering"
agent-device wait 'label="Topic One"' 15000 >/dev/null || fail "no Topic One"
agent-device wait absent 'label="Searching…"' 15000 >/dev/null || fail "first read did not end"
agent-device wait stable 500 8000 >/dev/null || fail "the keyboard did not settle"
capture before
if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then
  hold_link
else
  link_fault on go-to.no-answer '{"times":"every"}' || exit 1
fi
agent-device type One >/dev/null || fail "could not type in Go to"
agent-device wait 'label="Searching…"' 5000 >/dev/null || fail "no read in the header"
capture reading
if [ "${MUXIFY_E2E_REAL_SSH:-0}" = 1 ]; then
  release_link
else
  agent-device wait 'label="Still searching…"' 10000 >/dev/null || fail "no eight-second search status"
  capture slow
  agent-device wait 'label="Not updated · Try again"' 5000 >/dev/null || fail "no retry after the lost answer"
  capture failed
  link_fault off go-to.no-answer || exit 1
  link_fault on go-to.slow '{"waitMs":6000}' || exit 1
  agent-device press 'label="Not updated · Try again"' >/dev/null || fail "retry was not available"
  agent-device wait 'label="Searching…"' 5000 >/dev/null || fail "retry did not show the search"
  capture retry
  link_fault off go-to.slow || exit 1
fi
agent-device wait absent 'label="Searching…"' 15000 >/dev/null || fail "the read did not end"
agent-device wait stable 500 8000 >/dev/null || fail "the answer did not settle"
capture after
cat "$(dirname "$0")/lib/Screen.swift" "$(dirname "$0")/go-to/appearance.swift" | swift - "$SHOTS" "${MUXIFY_E2E_REAL_SSH:-0}" || fail "Go to moved"
agent-device close >/dev/null 2>&1
echo "PASS"
