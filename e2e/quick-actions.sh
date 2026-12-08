#!/bin/bash
# e2e: gesture:grip
# e2e proves: `src/components/grip-quick-grid.tsx` `src/components/quick-action-key.tsx` `src/app/quick-actions.tsx` `src/lib/quick-actions.ts` `src/keyboard/run-quick-action.ts` `src/navigation/grip.ts`
#
# The Quick actions grid of the Grip, on the Terminal Screen.
#
# What this proves, against the sandbox's Session 0, with Quick actions in the
# Fan's 11 o'clock slot and the default tiles (Zoom Pane and New Window on the
# top row, Split down and Split right on the bottom one), Split right in the
# bottom right tile and New Window in the top right one, the two that a
# straight line reaches:
#
#   1  a slide to the Quick actions slot opens the grid under the finger, and a
#      lift outside the tiles runs nothing
#   2  a slide on to the bottom right tile and a lift there runs Split right:
#      the Window has two Panes
#   3  a slide on to the top right tile and a lift there runs New Window
#
# agent-device draws straight lines only, and the Fan wants a bend. So the slide
# starts at the button's lower right corner and crosses the 44 points round its
# centre at 132 degrees, where Quick actions lights, and goes on up and to the
# left. The grid opens by the point where the finger lit the slot, so a probe
# slide, lifted at once, reads where the grid is from the app's log, and the
# slide to a tile goes on along the same line to the tile's centre. The slide to
# the dead centre, and a dimmed tile, need a bend and are tried in the unit
# tests of navigation/grip.ts and lib/grip-actions.ts.
#
# Requires a configured .env.local and a booted simulator.
# Usage:  ios-sim run iphone -- bash e2e/quick-actions.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SESSION=0
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || DEVICE_ARGS=(--udid "$MUXIFY_E2E_DEVICE")
# How far the finger moves each second, in points: slow, so it stays inside the Grip's 20 points for the 250 ms hold.
SPEED=50

on_host() { sh -c "$*" 2>/dev/null; }
fail() { echo "FAIL: $1"; exit 1; }

shot() {
  [ -n "${MUXIFY_E2E_SHOTS:-}" ] || return 0
  mkdir -p "$MUXIFY_E2E_SHOTS"
  agent-device screenshot "$MUXIFY_E2E_SHOTS/$1.png" >/dev/null 2>&1 || echo "no screenshot $1"
}

attach() {
  agent-device close >/dev/null 2>&1
  agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
  agent-device wait 'label="Host Dev Host"' 25000 >/dev/null 2>&1
  agent-device press 'label="Host Dev Host"' >/dev/null 2>&1
  agent-device wait 'label="Host Options"' 15000 >/dev/null 2>&1
  agent-device wait 1500 >/dev/null 2>&1  # Home is under the Host Screen until the push settles
  agent-device wait "label=\"Session $SESSION\"" 15000 >/dev/null 2>&1
  agent-device press "label=\"Session $SESSION\"" >/dev/null 2>&1
  agent-device wait 'label="Open Terminal chooser" enabled=true' 20000 >/dev/null 2>&1 || { shot attach-failed; fail "never reached Connected"; }
  agent-device wait 'role="text-view" editable=true' 20000 >/dev/null 2>&1 || fail "the Surface never became ready for input"
  wait_until 10 "the Grip in the tree" grip_in_tree || fail "the Grip is not in the accessibility tree"
}

grip_centre() {
  agent-device snapshot --json 2>/dev/null | python3 -c "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    r = n.get('rect') or n.get('frame') or {}
    if n.get('label') == 'Grip actions' and r.get('width', 0) < 100:
        print(int(r['x'] + r['width'] / 2), int(r['y'] + r['height'] / 2)); break
"
}

grip_in_tree() { [ -n "$(grip_centre)" ]; }

LOGS() { echo "$DATA/muxify-logs"; }
# How many times the app's log has a line whose text starts with $1.
said() { grep -rhF "\"text\":\"$1" "$(LOGS)" 2>/dev/null | wc -l | tr -d ' '; }
said_gt() { [ "$(said "$1")" -gt "$2" ]; }
said_more() { wait_until 15 "the log to say $1" said_gt "$1" "$2"; }
# Where the grid opened last, as `left top right bottom`.
grid_at() {
  grep -rhF '"text":"the Quick actions grid is at ' "$(LOGS)" 2>/dev/null | tail -1 | sed -E 's/.*grid is at ([-0-9,]+)".*/\1/' | tr ',' ' '
}

# One slow straight slide from $1,$2 to $3,$4. At least 1.5 seconds, so the Fan opens in it.
slide() {
  local ms
  ms=$(python3 -c "import math; print(max(1500, int(math.hypot($3 - $1, $4 - $2) / $SPEED * 1000)))")
  agent-device gesture pan "$1" "$2" "$((${3%.*} - ${1%.*}))" "$((${4%.*} - ${2%.*}))" "$ms" >/dev/null 2>&1
}

# The line of every slide: from the button's lower right corner through the point 44.5 points from its centre at
# 132 degrees. `along $k` is the point $k times as far along from the corner: 1 is the crossing.
along() {
  python3 -c "
import math
gx, gy, k = $GX, $GY, $1
a = math.radians(132)
sx, sy = gx + 20, gy + 20
px, py = gx + 44.5 * math.cos(a), gy - 44.5 * math.sin(a)
print(int(sx + k * (px - sx)), int(sy + k * (py - sy)))
"
}

# The point on the line that is the middle of tile $1 (0 top left, 1 top right, 2 bottom left, 3 bottom right) of the
# grid at $2 $3 $4 $5, or nothing when the line misses it by more than 10 points inside the tile.
tile_point() {
  python3 -c "
import math
gx, gy, tile = $GX, $GY, $1
left, top, right, bottom = $2, $3, $4, $5
w, h = (right - left) / 2, (bottom - top) / 2
cx, cy = left + w * (tile % 2) + w / 2, top + h * (tile // 2) + h / 2
a = math.radians(132)
sx, sy = gx + 20, gy + 20
px, py = gx + 44.5 * math.cos(a), gy - 44.5 * math.sin(a)
best = min(((sx + k / 20 * (px - sx) - cx) ** 2 + (sy + k / 20 * (py - sy) - cy) ** 2, k) for k in range(20, 200))
k = best[1] / 20
x, y = sx + k * (px - sx), sy + k * (py - sy)
if abs(x - cx) < w / 2 - 10 and abs(y - cy) < h / 2 - 10:
    print(int(x), int(y))
"
}

panes_are() { [ "$(panes)" = "$1" ]; }
panes() { on_host "tmux display-message -p -t '$SESSION:0' '#{window_panes}'"; }
windows_are() { [ "$(windows)" = "$1" ]; }
windows() { on_host "tmux display-message -p -t '$SESSION:' '#{session_windows}'"; }

# Opens the grid with a slide that lifts just past the slot, outside the tiles, and leaves its place in $GRID.
probe() {
  local before lifted
  before=$(said "the Quick actions grid is at ")
  lifted=$(said "the Grip lifted")
  slide "$((GX + 20))" "$((GY + 20))" $(along 1.12)
  said_more "the Quick actions grid is at " "$before" || fail "the slide to the Quick actions slot opened no grid"
  GRID=$(grid_at)
  said_more "the Grip lifted" "$lifted" || fail "the slide did not end"
}

# Settings for this run: Quick actions in the 11 o'clock slot, and the default tiles.
python3 - "$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, os, sys
path = sys.argv[1]
settings = json.load(open(path)) if os.path.exists(path) else {}
settings["gripActions"] = ["quick-actions", "go-to", "compose"]
settings.pop("gripQuickTiles", None)
json.dump(settings, open(path, "w"))
PY
DATA=$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents
[ "$(panes)" = 1 ] || fail "Window 0 does not start with one Pane"

echo "1/3  a slide to Quick actions opens the grid, and a lift outside the tiles runs nothing"
attach
read -r GX GY <<<"$(grip_centre)"
[ -n "${GX:-}" ] || fail "the Grip is not in the accessibility tree"
RAN=$(said "the Quick actions ran")
probe
read -r L T R B <<<"$GRID"
[ -n "${B:-}" ] || fail "the log has no place for the grid"
# The grid is up and to the left of the finger, which lit the slot between 44 and 60 points from the button.
[ "$R" -lt "$GX" ] && [ "$B" -lt "$GY" ] || fail "the grid is at $GRID, not up and left of the Grip at $GX,$GY"
[ "$(said "the Quick actions ran")" = "$RAN" ] || fail "a lift outside the tiles ran a tile"
[ "$(panes)" = 1 ] || fail "a lift outside the tiles split the Window"
echo "      the grid opened at $GRID, and the lift ran nothing"

echo "2/3  a slide to the bottom right tile and a lift there runs Split right"
POINT=$(tile_point 3 $GRID)
[ -n "$POINT" ] || fail "the line misses the bottom right tile of the grid at $GRID"
RAN=$(said "the Quick actions ran split-right")
slide "$((GX + 20))" "$((GY + 20))" $POINT
said_more "the Quick actions ran split-right" "$RAN" || fail "the lift on the bottom right tile ran no Split right"
wait_until 10 "two Panes" panes_are 2 || fail "Split right left $(panes) Panes in Window 0"
echo "      the lift ran Split right: Window 0 has two Panes"

echo "3/3  a slide to the top right tile runs New Window"
agent-device wait 'role="text-view" editable=true' 20000 >/dev/null 2>&1 || fail "the Surface did not come back after the split"
wait_until 10 "the Grip in the tree" grip_in_tree || fail "the Grip is not in the accessibility tree"
read -r GX GY <<<"$(grip_centre)"
probe
POINT=$(tile_point 1 $GRID)
[ -n "$POINT" ] || fail "the line misses the top right tile of the grid at $GRID"
RAN=$(said "the Quick actions ran new-window")
OPENED=$(said "the Quick actions grid is at ")
slide "$((GX + 20))" "$((GY + 20))" $POINT &
SLIDE=$!
# The finger is still on its way to the tile, so the grid is on screen.
said_more "the Quick actions grid is at " "$OPENED" || fail "the slide to the tile opened no grid"
# simctl, not agent-device: its screenshot takes longer than the slide.
[ -z "${MUXIFY_E2E_SHOTS:-}" ] || { mkdir -p "$MUXIFY_E2E_SHOTS"; xcrun simctl io "${MUXIFY_E2E_DEVICE:-booted}" screenshot "$MUXIFY_E2E_SHOTS/quick-actions-grid.png" >/dev/null 2>&1; }
wait "$SLIDE"
said_more "the Quick actions ran new-window" "$RAN" || fail "the lift on the top right tile ran no New Window"
wait_until 10 "a second Window" windows_are 2 || fail "New Window left $(windows) Windows in the Session"
echo "      the lift ran New Window: the Session has two Windows"
echo "PASS"
