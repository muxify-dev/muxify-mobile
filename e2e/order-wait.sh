#!/bin/bash
# e2e: journey:order-wait
# e2e proves: `src/domain/order-wait.ts` `src/domain/touch-hold.ts` `src/hooks/use-touch-hold.ts` `src/components/home-board.tsx` `src/components/home-list-parts.tsx` `src/components/home-section-rows.ts` `src/components/home-hosts-menu.tsx` `src/domain/host-refresh.ts` `src/domain/viewport-probe.ts`
#
# A Host's order changes on Home's one list (ADR 0083), against a sandboxed
# Muxify on this Mac (see e2e/sandbox.sh). The Mac holds 30 Topics, so the
# list is longer than the screen. It proves, with the Host CLI that has sort
# keys (MUXIFY_HOST_CLI_DIR, as `one-list`):
# - a reorder of cards below the rows on screen shows by itself, with no line;
# - a reorder of a card on screen does not move any row, and the Waiting changes button
#   in the bar shows, with Show in its menu (label "Show 1 change from Dev
#   Host", ADR 0088), until a tap on Show; the button moves no row when it
#   comes or goes;
# - the changes that wait show when the user leaves Home;
# - with the list scrolled to the middle, a card that the Host adds above the
#   rows on screen waits behind Show and moves no row, until Show;
# - a pull to refresh applies the changes that wait, and the Waiting changes button goes.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
COUNT=30

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

snap_once() {
  agent-device snapshot -i --json >"$SNAPSHOT" 2>/dev/null && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 10 "a snapshot of the screen" snap_once; }

# The labels of the Topic cards that are on screen, top to bottom, on one line.
# The snapshot holds only the rows that the scroll view shows. A card is a
# Button: when agent-device reads the tree through XCTest, the scroll view and
# its containers also carry the label of a card ("Topic T05").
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

echo "== A reorder below the rows on screen"
muxify topic move --topic T30 --before T29 --json >/dev/null || fail "no move of T30"
wait_until 10 "the Mac has T30 before T29" mac_ends "T30 T29" || fail "the Mac has '$(mac_listing)'"
# absence: a line that says "N changes" for cards below the screen must not come, however long the cap of the Touch hold runs (2 s)
sleep 3
no_line || fail "the line shows for a reorder of cards that are not on screen"
[ "$(order_on_screen)" = "$first_screen" ] || fail "the rows on screen moved: '$(order_on_screen)'"
agent-device scroll bottom --settle >/dev/null 2>&1
wait_until 15 "T30 before T29 at the end of the list" screen_ends "T30 T29" || fail "the end of the list shows '$(order_on_screen)'"
wait_until 30 "the top of the list" at_top "T01 T02 T03" || fail "the top shows '$(order_on_screen)'"
echo "ok: a reorder below the screen showed by itself, with no line"

echo "== A reorder of a card on screen"
muxify topic move --topic T03 --before T01 --json >/dev/null || fail "no move of T03"
wait_until 10 "the Mac has T03 first" mac_starts "T03 T01 T02" || fail "the Mac has '$(mac_listing)'"
wait_until 20 "the line of the waiting change" line_shows || fail "no Show for the change of T03"
# absence: the rows on screen must not move while the change waits, longer than the Touch hold's cap (2 s)
sleep 4
[ "$(order_on_screen | cut -c1-11)" = "T01 T02 T03" ] || fail "rows moved before Show: '$(order_on_screen)'"
# the Waiting changes button is no row: with it on screen, each card keeps its edge
[ "$(card_edges)" = "$first_edges" ] || fail "the Waiting changes button moved a row: '$(card_edges)' was '$first_edges'"
line_shows || fail "the Waiting changes button went before Show"
press_show || fail "no tap on Show"
wait_until 15 "the new order after Show" screen_starts "T03 T01 T02" || fail "Show left '$(order_on_screen)'"
wait_until 10 "the Waiting changes button gone after Show" no_line || fail "the Waiting changes button stays after Show"
[ "$(card_edges)" = "$first_edges" ] || fail "the Waiting changes button going moved a row: '$(card_edges)' was '$first_edges'"
echo "ok: the change waited behind Show, the Waiting changes button moved no row, and Show applied the change"

echo "== Leaving Home"
muxify topic move --topic T05 --before T03 --json >/dev/null || fail "no move of T05"
wait_until 20 "the line of the waiting change" line_shows || fail "no Show for the change of T05"
agent-device press 'role=button label="Settings"' >/dev/null 2>&1
agent-device wait 'role=button label="Logs"' 8000 >/dev/null 2>&1 || fail "Settings did not open"
agent-device press 'id="BackButton"' >/dev/null 2>&1
agent-device wait 'label="Home view"' 8000 >/dev/null 2>&1 || fail "Home did not come back"
wait_until 15 "the order that waited, with no line" screen_starts "T05 T03 T01" || fail "Home shows '$(order_on_screen)' after a visit to Settings"
no_line || fail "the line stays after Home was left"
echo "ok: a visit to Settings applied the waiting change"

echo "== A card added above the rows on screen, mid-list"
agent-device swipe 200 700 200 250 >/dev/null 2>&1
agent-device swipe 200 700 200 250 >/dev/null 2>&1
agent-device wait stable 500 8000 >/dev/null 2>&1
mid_order="$(order_on_screen)"
mid_edges="$(card_edges)"
echo "mid-list: $mid_order"
[[ "$mid_order" != T05* ]] || fail "the list is not scrolled: '$mid_order'"
id=$(muxify topic new TNEW --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || fail "no new Topic"
mkdir -p "$MUXIFY_E2E_ROOT/TNEW"
muxify topic add-session "$MUXIFY_E2E_ROOT/TNEW" --topic "$id" --json >/dev/null || fail "no Session for TNEW"
muxify topic move --topic TNEW --before T05 --json >/dev/null || fail "no move of TNEW"
wait_until 10 "the Mac has TNEW first" mac_starts "TNEW T05" || fail "the Mac has '$(mac_listing)'"
wait_until 20 "the Waiting changes button, with the list scrolled" line_shows || fail "no Waiting changes button for the card added above the rows on screen"
# absence: no row moves while the change waits, longer than the Touch hold's cap (2 s)
sleep 4
shot show-mid-list
[ "$(order_on_screen)" = "$mid_order" ] || fail "rows moved before Show: '$(order_on_screen)' was '$mid_order'"
[ "$(card_edges)" = "$mid_edges" ] || fail "the Waiting changes button moved a row: '$(card_edges)' was '$mid_edges'"
press_show || fail "no tap on Show"
wait_until 10 "the Waiting changes button gone after Show" no_line || fail "the Waiting changes button stays after Show"
# the list keeps the rows that the user reads, so what Show applied is at the top
wait_until 30 "the new card at the top" at_top "TNEW T05" || fail "the top shows '$(order_on_screen)' after Show"
echo "ok: a card added above the rows on screen waited behind Show and moved no row"

echo "== A pull to refresh"
muxify topic move --topic T03 --before TNEW --json >/dev/null || fail "no move of T03"
wait_until 10 "the Mac has T03 first" mac_starts "T03 TNEW" || fail "the Mac has '$(mac_listing)'"
wait_until 20 "the Waiting changes button of the waiting change" line_shows || fail "no Waiting changes button for the move of T03"
# absence: the rows on screen must not move while the change waits, longer than the Touch hold's cap (2 s)
sleep 4
screen_starts "TNEW T05" || fail "rows moved before the pull: '$(order_on_screen)'"
# A synthetic pull does not always reach the refresh threshold, so the suite pulls again until the list shows the new order.
PULLS="$MUXIFY_E2E_ROOT/pulls"
: >"$PULLS"
pulled() {
  screen_starts "T03 TNEW" && return 0
  echo x >>"$PULLS"
  if (( $(wc -l <"$PULLS") % 2 )); then agent-device swipe 200 300 200 700 >/dev/null 2>&1
  else agent-device scroll up --pixels 500 --duration-ms 800 >/dev/null 2>&1; fi
  return 1
}
wait_until 45 "the new order after a pull" pulled || fail "the pull left '$(order_on_screen)' after $(wc -l <"$PULLS") pulls"
wait_until 10 "the Waiting changes button gone after the pull" no_line || fail "the Waiting changes button stays after the pull"
echo "ok: a pull to refresh applied the change that waited behind Show"

agent-device close >/dev/null 2>&1
echo "PASS"
