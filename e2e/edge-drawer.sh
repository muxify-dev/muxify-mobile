#!/bin/bash
# e2e: gesture:grip
# e2e proves: `src/components/edge-drawer.tsx` `src/components/edge-grip.tsx` `src/components/grip-fan.tsx` `src/components/grip-glass.tsx` `src/hooks/use-edge-drawer-rows.ts` `src/domain/destinations.ts` `src/navigation/grip.ts` `src/lib/grip-actions.ts` `src/app/grip-actions.tsx` `src/lib/inertia.ts`
#
# The Grip, its Fan and the Edge Drawer, on the Terminal Screen and the Web View.
#
# What this proves, against the sandbox's Session 0, with Window 0 split in
# two Panes and a Window 1 `logs` whose Browser has one Tab, and some more
# Windows after it (see extra_windows). Window 0 keeps one Pane after the
# Pane Swipe. The drawer lists the Mac Tabs of the Window on screen only (ADR 0079), so Window 1
# gets a Phone Tab before step 6:
#
#   1  a hold and a slide up and to the left run the Go to action, which opens
#      the Go to sheet over the Terminal Screen, and
#      a pick in it goes to the Session, one Back from Home
#   2  a hold and a slide to the left run the Options action, which opens the
#      Options sheet
#   3  a hold, a slide up to Destinations and on to a Pane row goes to that Pane.
#      The first slide up opens the Edge Drawer at the point where the finger
#      lit Destinations, and its lift in the Lift Lane closes it and picks
#      nothing: the drawer is drag-only. The drawer lists no Tab of the Mac of
#      another Window, and its last row is All tabs
#   4  a quick drag that starts on the Grip is still a Pane Swipe
#   5  the drawer lists two Mac Tabs of the Window on screen right above
#      All tabs, the Tab that the Mac shows first, then the Browser's order
#   6  a slide onto a Phone Tab of another Window goes to that Window first,
#      then opens the page in the Web View
#   7  the Web View has the Grip too: Go to runs there as a sheet over the
#      page, and a pick in it goes to the Session
#   8  after a lost link, with keys that cannot reach the Pane, a hold on the
#      Grip still opens the Fan, and a Window pick on the Web View goes back
#      to the Terminal Screen on that Window. That a lift on the Grip, where
#      the Fan opened, runs nothing is in src/navigation/grip.test.ts
#
# Jest proves which row the drawer marks as on screen: the Tab on the Web
# View, and the active Pane or the Window on the Terminal Screen
# (src/domain/destinations.test.ts). Jest proves that a pick of All tabs opens
# the Title Sheet at Phone tabs, and that a pick of a Mac row opens a Phone Tab
# (src/hooks/use-title-sheet-drawer.test.tsx): they are the rows nearest the
# finger, which a straight slide does not reach.
#
# agent-device draws straight lines only, and the Fan wants a bend: up to
# light Destinations, then left to a row. So a slide to a row is one straight
# line from the button's lower right corner that crosses the 44 points round
# the button's centre just left of straight up, where Destinations lights, and
# goes on to the row. Such a line reaches a row only if it is the third row or
# higher from the bottom: nearer the finger it ends in the Lift Lane. And the
# list must have no more than the five rows that the panel shows. A list that
# scrolls moves under the held finger, and the second drawer of a run, the one
# that picks, then took the row below the one it was aimed at. So extra_windows
# and the one Pane of Window 0 put the row we slide to there. See slide_to.
#
# A slide is slow, 50 points a second, so the finger stays within the Grip's
# 20 points for its 250 ms hold. It is no longer than 6 seconds, as a longer
# slide lifts early in agent-device's runner. The place of each row is what
# the drawer writes to the app's log: see slide_to. The Lift Lane, a lift
# outside the panel and the automatic scroll are tried on a device.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  bash e2e/edge-drawer.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/attach.sh"

APP=dev.muxify.app
SESSION=0
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || DEVICE_ARGS=(--udid "$MUXIFY_E2E_DEVICE")

TAB_URL=https://example.com/
# The Phone Tab of Window 1, which the suite writes before step 6. Its row's name is its title: the real
# title of TAB_URL, so the name stays when the phone loads the page.
PAGE_TITLE="Example Domain"
# How far the finger moves each second, in points. At 50 a 280 point slide ends within the runner's 6 seconds.
SPEED=50
# The rows of the drawer that a straight slide reaches, as the y of their centres on an iPhone 17 whose
# last row is level with the finger at 393: from the third from the bottom up.
ROW_HIGHEST=201
ROW_LOWEST=297

on_host() { sh -c "$*" 2>/dev/null; }

fail() { echo "FAIL: $1"; exit 1; }

# Makes $1 Windows come after Window 1: more1, more2 and so on. The next
# probe waits until the drawer lists them.
extra_windows() {
  local want=$1 have i
  have=$(on_host "tmux list-windows -t '$SESSION:' -F '#{window_name}'" | grep -c '^more')
  for ((i = have + 1; i <= want; i++)); do
    on_host "tmux new-window -d -t '$SESSION:$((i + 1))' -n more$i"
  done
  for ((i = have; i > want; i--)); do
    on_host "tmux kill-window -t '$SESSION:$((i + 1))'"
  done
}

# The Terminal Screen is ready for input and has its Grip. $1 is when, for the failure messages.
grip_ready() {
  agent-device wait 'label="Open Terminal chooser" enabled=true' 20000 >/dev/null 2>&1 \
    || fail "never reached Connected${1:+ $1}"
  agent-device wait 'role="text-view" editable=true' 20000 >/dev/null 2>&1 \
    || fail "the Surface never became ready for input${1:+ $1}"
  wait_until 10 "the Grip on screen" grip_shown || fail "the Grip is not in the accessibility tree"
}

attach_to_grip() {
  attach_session "$SESSION" "${DEVICE_ARGS[@]}"
  grip_ready
}

# Opens Session 0 from Home, which a Back went to, and reads the Grip again. The app
# does not launch again, so its Log has no keyboard of this open to wait for (e2e/lib/attach.sh).
reattach() {
  agent-device press "role=button label=\"Session $SESSION\"" >/dev/null 2>&1
  grip_ready "after the Back"
  read -r GX GY <<<"$(grip_centre)"
}

# The active Window's index and its active Pane's, as `window.pane`.
# `$SESSION:` and not `$SESSION`: tmux reads a bare `0` as Pane 0 of the current Window.
now() { on_host "tmux display-message -p -t '$SESSION:' '#{window_index}.#{pane_index}'"; }
now_is() { [ "$(now)" = "$1" ]; }
expect_now() { wait_until 10 "tmux at $1" now_is "$1" 2>/dev/null || fail "$2: tmux is at '$(now)', not '$1'"; }

# The Grip's centre on screen, as `x y`, from the accessibility tree.
grip_centre() {
  agent-device snapshot --json 2>/dev/null | python3 -c "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    # The label alone: the JSON gives the native view's class as its role, not button. The
    # screen and the area round the Grip carry its label too, so take the one that is small.
    r = n.get('rect') or n.get('frame') or {}
    if n.get('label') == 'Grip actions' and r.get('width', 0) < 100:
        print(int(r['x'] + r['width'] / 2), int(r['y'] + r['height'] / 2)); break
"
}
grip_shown() { [ -n "$(grip_centre)" ]; }

# Reads the Grip's centre again. A screen whose tree does not show it, such as the page of
# the Web View, keeps the centre of the last screen that did: it is in the same place.
refresh_grip() {
  local x y
  read -r x y <<<"$(grip_centre)"
  [ -z "${x:-}" ] || { GX=$x; GY=$y; }
}

# How many times the app's log has a line whose text is exactly $1.
said() { grep -rhF "\"text\":\"$1\"" "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }
said_over() { [ "$(said "$1")" -gt "$2" ]; }
# Waits for `said "$1"` to pass $2, and says whether it did.
said_more() { wait_until 10 "\"$1\" in the app's log" said_over "$1" "$2"; }

# How many times the app's log says the Topology has no Windows. After a Pane
# switch that is the black screen: a reply paired with the wrong command.
no_windows() { grep -rhF '"text":"no Windows"' "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }

# On a phone the open drawer lies on a scrim, which closes it on a tap. A
# `text=` selector would not do: it ignores case, so SESSION matches the
# Session title of the navigation bar.
drawer_open() { agent-device is exists 'label="Close Destinations"' >/dev/null 2>&1; }
# How many times the app's log says where the drawer's rows are.
picks() { grep -rhF ' in the Edge Drawer"' "$DATA/muxify-logs" 2>/dev/null | grep -cF '"text":"picked ' | tr -d ' '; }
picks_over() { [ "$(picks)" -gt "$1" ]; }
rows_said() { grep -rhF 'the Edge Drawer shows ' "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }
rows_over() { [ "$(rows_said)" -gt "$1" ]; }
# Where the finger last lit Destinations, as `x y`.
opened_at() {
  grep -rhF '"the Edge Drawer opened at ' "$DATA/muxify-logs" 2>/dev/null | tail -1 \
    | sed -E 's/.* at ([0-9]+),([0-9]+)".*/\1 \2/'
}
# What the drawer wrote when it last opened: where the finger lit Destinations, then its rows.
last_batch() {
  local newest
  newest=$(ls -t "$DATA"/muxify-logs/* 2>/dev/null | head -1)
  grep -hF -e '"the Edge Drawer opened at ' -e '"the Edge Drawer shows ' "$newest" 2>/dev/null \
    | awk '/opened at/ { batch = "" } { batch = batch $0 "\n" } END { printf "%s", batch }'
}
# Where the drawer put the row with the label $1 when it last opened, as `x y`.
row_at() {
  last_batch | grep -F "\"the Edge Drawer shows $1 at " | tail -1 | sed -E 's/.* at ([0-9]+),([0-9]+)".*/\1 \2/'
}
# The rows the drawer wrote when it last opened are those of what tmux has now: the Phone
# Tab of Window 1 once the suite wrote it, each Window of the Session, and the Panes of the
# active Window when it has more than one. A row that comes later moves the rows above it.
rows_current() {
  local batch panes
  batch=$(last_batch)
  [ -z "${PHONE_TAB:-}" ] || grep -qF "shows Tab $PAGE_TITLE at " <<<"$batch" || return 1
  [ "$(grep -oE 'shows Window [0-9]+ ' <<<"$batch" | awk '{ print $3 }' | sort -n | tr '\n' ' ')" \
    = "$(on_host "tmux list-windows -t '$SESSION:' -F '#{window_index}'" | sort -n | tr '\n' ' ')" ] || return 1
  panes=$(on_host "tmux display-message -p -t '$SESSION:' '#{window_panes}'")
  [ "${panes:-0}" -gt 1 ] || panes=0
  [ "$(grep -c 'shows Pane ' <<<"$batch")" = "$panes" ]
}

# The Go to sheet is over the screen that asked for it, and its field has the keys.
expect_go_to_sheet() {
  agent-device wait 'label="Go to field"' 10000 >/dev/null 2>&1 || fail "$1: the Go to sheet did not open"
}

cancel_go_to() {
  agent-device wait 'role=button label="Cancel Go to"' 10000 >/dev/null 2>&1 || fail "the Go to sheet has no Cancel"
  agent-device press 'role=button label="Cancel Go to"' >/dev/null 2>&1 || fail "no press on the Cancel of Go to"
  agent-device wait absent 'label="Go to field"' 10000 >/dev/null 2>&1 || fail "Cancel did not close the Go to sheet"
}

# A pick in the Go to sheet ends on the screen of its Session with no sheet left, and one Back from there goes to
# Home: no second Terminal Screen or Web View is under it.
pick_in_go_to() {
  agent-device press 'role=button label="Session 0"' >/dev/null 2>&1 || fail "$1: no press on the Session row of Go to"
  agent-device wait absent 'label="Go to field"' 10000 >/dev/null 2>&1 || fail "$1: the Go to sheet stayed after a pick"
  agent-device wait 'id="BackButton"' 10000 >/dev/null 2>&1 || fail "$1: no screen with a Back button after a pick"
  agent-device press 'id="BackButton"' >/dev/null 2>&1 || fail "$1: no press on Back after a pick"
  agent-device wait 'label="Home view"' 10000 >/dev/null 2>&1 || fail "$1: Back after a pick did not go to Home"
  # Home is in the tree under the Terminal Screen too: the pop is over once the Header's titles are gone.
  agent-device wait absent 'id="header-title"' 10000 >/dev/null 2>&1 || fail "$1: Back after a pick left a Terminal Screen on top"
  agent-device wait absent 'id="web-view-title"' 10000 >/dev/null 2>&1 || fail "$1: Back after a pick left a Web View on top"
}

# One slow straight slide of the finger, from $1,$2 to $3,$4, at SPEED points a second.
# At least $5 ms, or 1.5 seconds: a shorter one is not slow enough for the Fan to open in it.
slide() {
  local ms
  # A hold while a push, a pop, a sheet or the drawer still moves can be lost.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  ms=$(python3 -c "import math; print(max(${5:-1500}, int(math.hypot($3 - $1, $4 - $2) / $SPEED * 1000)))")
  agent-device gesture pan "$1" "$2" "$((${3%.*} - ${1%.*}))" "$((${4%.*} - ${2%.*}))" "$ms" >/dev/null 2>&1
}

# The finger starts at the button's lower right corner and crosses the 44 points round its
# centre at 7 points left of straight up, 3 points inside the edge of where Destinations lights.
# `bend $k` is the line's point $k times as far along: 1 is the crossing.
bend() {
  python3 -c "
gx, gy, k = $GX, $GY, $1
sx, sy, lx, ly = gx + 20, gy + 20, gx - 7, gy - 43.5
print(int(sx + k * (lx - sx)), int(sy + k * (ly - sy)))
"
}

# Holds the Grip, slides on past Destinations, and lifts in the Lift Lane: the drawer opens and closes.
# The slide takes at least $1 ms. The last quarter of it is what the drawer gets to lay out.
slide_up() {
  local x y
  refresh_grip
  read -r x y <<<"$(bend 1.35)"
  slide "$((GX + 20))" "$((GY + 20))" "$x" "$y" "$1"
}

# A hold, a slide to Destinations and a lift there, which picks nothing, make the drawer
# write where it opened and where its rows are. It goes again while its rows are not yet
# those of what tmux has now: see rows_current.
probe() {
  local before ms
  # A busy Mac can lay the drawer out late, so each next slide is slower. agent-device lifts after 6 seconds.
  for ms in 1500 3500 5500; do
    before=$(rows_said)
    slide_up "$ms"
    # The drawer writes its rows one after the other.
    wait_until 5 "the drawer's rows in the app's log" rows_over "$before" 2>/dev/null \
      && wait_until 3 "the rows of what tmux has now" rows_current 2>/dev/null && return 0
    # The drawer of that hold slides out after the lift.
    agent-device wait absent 'label="Close Destinations"' 3000 >/dev/null 2>&1
  done
  return 1
}

# What the first slide up of a run proves: the drawer opened where the finger
# lit Destinations, and the lift in the Lift Lane closed it and picked nothing.
lane_checks() {
  local AX AY
  read -r AX AY <<<"$(opened_at)"
  [ -n "${AX:-}" ] || fail "the slide did not open the drawer"
  # The finger lit Destinations between 44 and 62 points above the centre, in the Lift Lane.
  [ "$AY" -le "$((GY - 44))" ] && [ "$AY" -ge "$((GY - 62))" ] \
    || fail "the drawer opened at $AX,$AY, not 44 to 62 points above the Grip at $GX,$GY"
  [ "$AX" -ge "$((GX + 22 - 44))" ] || fail "the drawer opened at $AX,$AY, outside the Lift Lane"
  agent-device wait absent 'label="Close Destinations"' 3000 >/dev/null 2>&1 || fail "the lift in the Lift Lane left the drawer open"
  expect_now "0.0" "a lift in the Lift Lane"
}

# Holds the Grip, slides on up to Destinations and on to the row with the label $1, and lifts there.
#
# The row shows only once the drawer opens, so the slide is in two parts: the probe, and
# then one slide along the same line, on to the row.
slide_to() {
  local x y ex ey before
  refresh_grip
  probe || fail "$2: the drawer did not list the Windows and Panes of tmux, and the Phone Tab once written"
  read -r x y <<<"$(row_at "$1")"
  [ -n "${x:-}" ] || fail "$2: the drawer has no row '$1'"
  # The drawer of that hold slides out after the lift. Over its scrim the
  # finger would close it, not hold the Grip.
  agent-device wait absent 'label="Close Destinations"' 3000 >/dev/null 2>&1
  [ -z "${LANE_CHECK:-}" ] || lane_checks
  # The line goes on to the row's height. Past the Lift Lane's edge at 358 it
  # lifts in the Lane, which picks nothing.
  read -r ex ey <<<"$(python3 -c "
gx, gy, ry = $GX, $GY, $y
sx, sy, lx, ly = gx + 20, gy + 20, gx - 7, gy - 43.5
k = (ry - sy) / (ly - sy)
print(int(sx + k * (lx - sx)), ry)
")"
  { [ "$y" -ge "$ROW_HIGHEST" ] && [ "$y" -le "$ROW_LOWEST" ]; } \
    || fail "$2: the row '$1' is at $y, not at $ROW_HIGHEST to $ROW_LOWEST, where a straight slide reaches it (see extra_windows)"
  before=$(picks)
  slide "$((GX + 20))" "$((GY + 20))" "$ex" "$ey" \
    || fail "$2: no slide from the Grip onto '$1'"
  # agent-device can answer before a long drag ends: the pick says it did.
  wait_until 15 "the pick of '$1'" picks_over "$before" || fail "$2: the slide onto '$1' picked nothing"
  agent-device wait absent 'label="Close Destinations"' 5000 >/dev/null 2>&1 \
    || fail "$2: the drawer stayed open after the pick of '$1'"
}

# Holds the Grip and slides from its centre to the slot at $1 degrees (90 is straight up, 180 is
# straight left), 120 points out, and lifts there.
slide_to_slot() {
  local x y
  refresh_grip
  read -r x y <<<"$(python3 -c "
import math
a = math.radians($1)
print(int($GX + 120 * math.cos(a)), int($GY - 120 * math.sin(a)))
")"
  slide "$GX" "$GY" "$x" "$y"
}

on_host "tmux split-window -h -t '$SESSION:0.0'; \
    tmux select-pane -t '$SESSION:0.0'; \
    tmux new-window -d -t '$SESSION:1' -n logs"
[ "$(on_host "tmux display-message -p -t '$SESSION:0' '#{window_panes}'")" = 2 ] || fail "Window 0 did not get its two Panes"
stored-tabs "$SESSION:1" 0 "$TAB_URL" || fail "could not store the Tab of Window 1"
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
# The Fan of these steps: Go to, Compose and Options. Since 0ccb67f the default puts Quick actions where Options was.
# The sandbox puts the Settings back after the run.
python3 - "$DATA/muxify-settings.json" <<'PY'
import json, os, sys
path = sys.argv[1]
settings = json.load(open(path)) if os.path.exists(path) else {}
settings["gripActions"] = ["go-to", "compose", "options"]
json.dump(settings, open(path, "w"))
PY

# escape date: 2026-12-06
# escape bug: Go to from the Grip shows the Host Screen before Go to
# escape found: user
# escape layer: e2e
# escape state: fixed
echo "1/8  a slide to Go to runs it, opens the Go to sheet, and a pick goes to the Session"
attach_to_grip
read -r GX GY <<<"$(grip_centre)"
[ -n "${GX:-}" ] || fail "the Grip is not in the accessibility tree"
RAN=$(said "the Fan ran go-to")
slide_to_slot 120
said_more "the Fan ran go-to" "$RAN" || fail "the lift on the Go to slot ran no Go to"
expect_go_to_sheet "Go to from the Terminal Screen"
pick_in_go_to "a pick from the Terminal Screen"
echo "      the Go to sheet over the Terminal Screen, a pick went to it, and one Back went to Home"
reattach

echo "2/8  a slide to Options runs it, and opens the Options sheet"
RAN=$(said "the Fan ran options")
slide_to_slot 180
said_more "the Fan ran options" "$RAN" || fail "the lift on the Options slot ran no Options"
agent-device wait 'role=button label="Close Options"' 10000 >/dev/null 2>&1 || fail "Options did not open its sheet"
# The button, not the first node with that label: that one is the dimmed area behind the sheet.
agent-device press 'role=button label="Close Options"' >/dev/null 2>&1
agent-device wait absent 'label="Close Options"' 10000 >/dev/null 2>&1 || fail "the Options sheet did not close"
echo "      the Options sheet opened and closed"

echo "3/8  a slide up to Destinations and on to a Pane row goes to that Pane, and the first lift in the Lift Lane picks nothing"
BLANK=$(no_windows)
LANE_CHECK=1 slide_to "Pane 1 bash" "a Pane"
expect_now "0.1" "a slide onto Pane 1"
# The probe of that slide wrote the rows. Window 1 has a Tab of the Mac and no Phone Tab, and Window 0 is on screen.
last_batch | grep -qF 'shows Tab ' && fail "the drawer lists a Phone Tab that is not there"
last_batch | grep -qF 'shows Mac Tab ' && fail "the drawer lists a Tab of the Mac of another Window"
[ "$(last_batch | grep -F 'the Edge Drawer shows ' | sort -t, -k2 -n | tail -1 | grep -c 'shows All tabs at ')" = 1 ] \
  || fail "All tabs is not the drawer's last row"
drawer_open && fail "the drawer stayed open after the pick"
[ "$(no_windows)" = "$BLANK" ] || fail "after the pick, the app's log says the Topology has no Windows"
echo "      on Pane 1, the drawer closed, and the Topology kept its Windows"

echo "4/8  a quick drag that starts on the Grip is still a Pane Swipe"
FANS=$(said "the Fan opened")
# A swipe while the screen still moves after the pick can be lost.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device gesture pan "$GX" "$GY" -220 0 300 >/dev/null 2>&1
# The Fan would open in the hold before the swipe ends, so its absence shows once the Pane changes.
expect_now "0.0" "a drag left from the Grip"
drawer_open && fail "a drag from the Grip opened the drawer"
[ "$(said "the Fan opened")" = "$FANS" ] || fail "a drag from the Grip opened the Fan"
echo "      the drag went to the next Pane, and no Fan or drawer opened"
# One Pane in Window 0 from here on, so the list has no Pane rows and stays short.
on_host "tmux kill-pane -t '$SESSION:0.1'"
[ "$(on_host "tmux display-message -p -t '$SESSION:0' '#{window_panes}'")" = 1 ] || fail "Window 0 kept its two Panes"

echo "5/8  the Mac Tabs of the Window on screen: two rows by the finger, the shown one first, then All tabs"
# Four Tabs, the second one shown on the Mac: the drawer lists it, then the first, and hides two.
stored-tabs "$SESSION:0" 1 https://example.org/first https://example.org/shown https://example.org/third https://example.org/fourth \
  || fail "could not store the Tabs of Window 0"
mac_rows() { last_batch | grep -F 'the Edge Drawer shows Mac Tab ' | sort -t, -k2 -n | sed -E 's/.*Mac Tab (.*) at [0-9]+,[0-9]+".*/\1/'; }
two_mac_rows() { [ "$(mac_rows | wc -l | tr -d ' ')" = 2 ]; }
for _ in 1 2 3; do
  probe || fail "the drawer did not open for the Mac Tabs"
  agent-device wait absent 'label="Close Destinations"' 3000 >/dev/null 2>&1
  two_mac_rows && break
done
two_mac_rows || fail "the drawer does not list two Mac Tabs of the Window on screen: $(mac_rows | tr '\n' ' ')"
mac_rows | head -1 | grep -qF '/shown' || fail "the Tab the Mac shows is not the first Mac row: $(mac_rows | tr '\n' ' ')"
mac_rows | tail -1 | grep -qF '/first' || fail "the second Mac row is not the next Tab in the Browser's order: $(mac_rows | tr '\n' ' ')"
[ "$(last_batch | grep -F 'the Edge Drawer shows ' | sort -t, -k2 -n | tail -1 | grep -c 'shows All tabs at ')" = 1 ] \
  || fail "All tabs is not the drawer's last row under the Mac rows"
expect_now "0.0" "a lift in the Lift Lane over the Mac rows"
stored-tabs "$SESSION:0" || fail "could not clear the Tabs of Window 0"
echo "      two Mac rows, the shown Tab first, and All tabs last; the lift picked nothing"

echo "6/8  a Phone Tab of another Window: its Window first, then the Web View"
# The Phone Tab goes in while the app does not run. `close` alone leaves it running, and a Listing that it
# saves at that moment writes the records back without the Phone Tab.
agent-device close >/dev/null 2>&1
xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
WINDOW_1=$(on_host "tmux display-message -p -t '$SESSION:1' '#{window_id}'")
python3 - "$DATA/muxify-records.json" "$SESSION" "$WINDOW_1" "$TAB_URL" "$PAGE_TITLE" <<'PY'
import datetime, json, sys
path, session, window, url, title = sys.argv[1:]
records = json.load(open(path))
records.setdefault("phoneTabs", []).append({
    "hostId": records["hosts"][0]["id"], "owner": {"kind": "session", "session": session}, "window": window,
    "url": url, "page": url, "title": title, "scrollY": 0,
    "at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
})
json.dump(records, open(path, "w"))
PY
PHONE_TAB=1
attach_to_grip
read -r GX GY <<<"$(grip_centre)"
# Window 0, Window 1, its Phone Tab, more1 and All tabs: the Phone Tab is third from the bottom.
extra_windows 1
slide_to "Tab $PAGE_TITLE" "a Phone Tab"
agent-device wait 'id="web-view-title"' 10000 >/dev/null 2>&1 || fail "the Phone Tab did not open the Web View"
expect_now "1.0" "a Phone Tab of Window 1"
echo "      Window 1, then the page in the Web View"

echo "7/8  the Web View has the Grip too: Go to runs there"
RAN=$(said "the Fan ran go-to")
slide_to_slot 120
said_more "the Fan ran go-to" "$RAN" || fail "the lift on the Go to slot ran no Go to on the Web View"
expect_go_to_sheet "Go to from the Web View"
pick_in_go_to "a pick from the Web View"
echo "      Go to from the Web View opened the sheet over the page, a pick went to its Session, and one Back went to Home"
# The Session's Place has this Tab, so the Session opens on the page again, as step 8 wants it.
agent-device press "role=button label=\"Session $SESSION\"" >/dev/null 2>&1
agent-device wait 'id="web-view-title"' 15000 >/dev/null 2>&1 || fail "the Session did not open on its page after the pick check"

# escape date: 2026-12-06
# escape bug: after a failed move or a lost link, a hold on the Grip does nothing for every Grip action
# escape found: user
# escape layer: e2e
# escape state: fixed
echo "8/8  after a lost link, a hold on the Grip still opens the Fan"
# Step 6 left the page on screen. The Session opens on it again after a relaunch, so the Grip goes back.
# Window 0, Window 1, its Phone Tab and All tabs: Window 0 is fourth from the bottom.
extra_windows 0
slide_to "Window 0 bash" "back to the Terminal Screen"
agent-device wait 'label="Open Terminal chooser" enabled=true' 10000 >/dev/null 2>&1 \
  || fail "a Window pick on the Web View did not go back to the Terminal Screen"
expect_now "0.0" "a Window pick on the Web View"
agent-device wait 'role="text-view" editable=true' 10000 >/dev/null 2>&1 \
  || fail "a Window pick on the Web View did not leave the Surface ready for input"
# The sandbox's sshd and its connections stop, so the link cannot come back. The app goes on trying, so the sign of the
# loss is the end of the Connection, not the phase `disconnected`, which comes only when the tries end.
stops() { grep -rhF '"text":"Connection ended: ' "$DATA/muxify-logs" 2>/dev/null | wc -l | tr -d ' '; }
stopped_over() { [ "$(stops)" -gt "$1" ]; }
STOPS=$(stops)
SSHD=$(cat "$MUXIFY_E2E_ROOT/sshd.pid")
pkill -P "$SSHD"
kill "$SSHD"
wait_until 20 "the Connection to end on the lost link" stopped_over "$STOPS" || fail "the Connection did not end when the sshd stopped"
OPENED=$(said "the Fan opened")
agent-device longpress 'role=button label="Grip actions"' 900 >/dev/null 2>&1
said_more "the Fan opened" "$OPENED" || fail "after the lost link, the hold on the Grip did not open the Fan"
echo "      the Fan opened with the link lost"

agent-device close >/dev/null 2>&1
echo "PASS"
