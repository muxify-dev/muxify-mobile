#!/bin/bash
# e2e: journey:order-wait
# e2e proves: `src/components/home-board.tsx` `src/components/home-list-parts.tsx` `src/domain/order-wait.ts`
#
# Cards that a Host adds above the rows on screen move no row on screen, while
# they wait behind Show and after Show applies them: Home's LazyVStack keeps
# its scroll anchor on the rows that the user reads (ADR 0081, ADR 0083). The
# Mac holds 30 Topics, the list is scrolled to the middle, and the Host adds
# three cards at the top. A List did not keep the anchor here (D2 of the
# "Native vs React Native drift" plan), so this suite guards the LazyVStack.
#
# A row edge may differ by EDGE_SLACK pt, less than a pixel and a half: the
# stack can lay the rows out again from another anchor row and round an edge
# to the other pixel. A row that moves by a row is 40 pt or more.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
COUNT=30
EDGE_SLACK=${EDGE_SLACK:-0.5}

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

snap_once() {
  agent-device snapshot -i --json >"$SNAPSHOT" 2>/dev/null && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 10 "a snapshot of the screen" snap_once; }

# The labels of the Topic cards that are on screen, top to bottom, on one line.
# The snapshot holds only the rows that the scroll view shows. A card is a
# Button: when agent-device reads the tree through XCTest, the scroll view and
# its containers also carry the label of a card.
order_on_screen() {
  snap || return 1
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
cards = sorted({(n["rect"]["y"], n["label"].removeprefix("Topic ")) for n in nodes
                if (n.get("label") or "").startswith("Topic ") and n.get("type") == "Button"})
print(" ".join(label for _, label in cards))
PY
}
mac_listing() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
print(" ".join(c["topic"]["label"] for c in e["bench_line_board"]["above"]))'
}
mac_ends() { [[ "$(mac_listing)" == *"$1" ]]; }
mac_starts() { [[ "$(mac_listing)" == "$1"* ]]; }
screen_ends() { [[ "$(order_on_screen)" == *"$1" ]]; }
screen_starts() { [[ "$(order_on_screen)" == "$1"* ]]; }
shot() { [ -z "${MUXIFY_E2E_SHOTS:-}" ] || { mkdir -p "$MUXIFY_E2E_SHOTS"; agent-device screenshot "$MUXIFY_E2E_SHOTS/$1.png" >/dev/null 2>&1; }; }
# The Waiting changes button shows while a change waits, and its menu has Show.
line_shows() { agent-device is exists 'label="Waiting changes"' >/dev/null 2>&1; }
# The top edge of each Topic card that is on screen, top to bottom: rows that do not move keep these.
card_edges() {
  snap || return 1
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
print(" ".join(str(y) for y in sorted({n["rect"]["y"] for n in nodes
      if (n.get("label") or "").startswith("Topic ") and n.get("type") == "Button"})))
PY
}
# `scroll top` stops on a long list after a pass or two, so a fling does it.
at_top() {
  agent-device swipe 200 300 200 700 >/dev/null 2>&1
  screen_starts "$1"
}
no_line() { ! agent-device is exists 'label="Waiting changes"' >/dev/null 2>&1; }
# Two lists of edges from card_edges are the same rows in the same places: as many
# edges, each within EDGE_SLACK pt. It prints the largest difference.
same_edges() {
  python3 - "$1" "$2" "$EDGE_SLACK" <<'PY'
import sys
a, b, slack = sys.argv[1].split(), sys.argv[2].split(), float(sys.argv[3])
if len(a) != len(b):
    sys.exit(1)
most = max((abs(float(x) - float(y)) for x, y in zip(a, b)), default=0.0)
print(f"largest edge difference {most:.2f} pt")
sys.exit(0 if most <= slack else 1)
PY
}

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

bash "$(dirname "$0")/topics-tab.sh" || exit 1
: >"$MUXIFY_CONFIG"

args=()
for n in $(seq -w 1 "$COUNT"); do
  id=$(muxify topic new "T$n" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
  mkdir -p "$MUXIFY_E2E_ROOT/T$n"
  muxify topic add-session "$MUXIFY_E2E_ROOT/T$n" --topic "$id" --json >/dev/null || exit 1
  args+=(--topic "T$n")
done
muxify topic choose-unbenched "${args[@]}" --json >/dev/null || exit 1

xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
agent-device open "$APP" --platform ios --relaunch || fail "open failed"
agent-device wait 'label="Home view"' 25000 >/dev/null || fail "no Home"
wait_until 60 "the Topics in the Mac's order" screen_starts "T01 T02 T03" || fail "the screen shows '$(order_on_screen)'"
first_screen="$(order_on_screen)"
first_edges="$(card_edges)"
echo "on screen: $first_screen"
[[ "$first_screen" != *T30* ]] || fail "T30 is on screen: the list is not longer than the screen"
echo "ok: a list longer than the screen"

echo "== Cards added above the rows on screen, mid-list, then Show"
agent-device swipe 200 700 200 250 >/dev/null 2>&1
agent-device swipe 200 700 200 250 >/dev/null 2>&1
agent-device wait stable 500 8000 >/dev/null 2>&1
mid_order="$(order_on_screen)"
mid_edges="$(card_edges)"
echo "mid-list: $mid_order @ $mid_edges"
[[ "$mid_order" != T01* ]] || fail "the list is not scrolled: '$mid_order'"
for name in TA TB TC; do
  id=$(muxify topic new "$name" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || fail "no new Topic $name"
  mkdir -p "$MUXIFY_E2E_ROOT/$name"
  muxify topic add-session "$MUXIFY_E2E_ROOT/$name" --topic "$id" --json >/dev/null || fail "no Session for $name"
  muxify topic move --topic "$name" --before T01 --json >/dev/null || fail "no move of $name"
done
wait_until 10 "the Mac has the new cards first" mac_starts "TA TB TC T01" || fail "the Mac has '$(mac_listing)'"
wait_until 20 "the Waiting changes button" line_shows || fail "no Waiting changes button for the cards added above the rows on screen"
# absence: no row moves while the change waits, longer than the Touch hold's cap (2 s)
sleep 4
[ "$(order_on_screen)" = "$mid_order" ] || fail "rows moved before Show: '$(order_on_screen)' was '$mid_order'"
now_edges="$(card_edges)"
same_edges "$now_edges" "$mid_edges" || fail "rows moved before Show: '$now_edges' was '$mid_edges'"
shot before-show
press_show || fail "no tap on Show"
wait_until 10 "the Waiting changes button gone after Show" no_line || fail "the Waiting changes button stays after Show"
agent-device wait stable 500 8000 >/dev/null 2>&1
# absence: a row that Show would move moves within this time
sleep 2
shot after-show
after_order="$(order_on_screen)"; after_edges="$(card_edges)"
echo "after Show: $after_order @ $after_edges"
[ "$after_order" = "$mid_order" ] || fail "the rows on screen changed at Show: '$after_order' was '$mid_order'"
same_edges "$after_edges" "$mid_edges" || fail "the rows on screen moved at Show: '$after_edges' was '$mid_edges'"
wait_until 30 "the new cards at the top" at_top "TA TB TC T01" || fail "the top shows '$(order_on_screen)'"
echo "ok: cards added above the rows on screen moved no row on screen, before or after Show"

agent-device close >/dev/null 2>&1
echo "PASS"
