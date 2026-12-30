#!/bin/bash
# e2e: seam:conversation
# e2e proves: `src/components/whole-entry-sheet.tsx` `e2e/lib/host-cli-answer.sh` `src/components/chat-view.tsx` `src/components/status-row.tsx` `src/components/chat-markdown.tsx` `src/chat/chat-rows.ts` `src/chat/conversation.ts` `src/chat/conversation-store.ts` `src/chat/older-entries.ts` `src/ssh/entry-reader.ts` `src/hooks/use-pane-view.ts` `src/chat/pending.ts` `src/hooks/use-conversation.ts` `src/hooks/use-pending-messages.ts` `src/ssh/conversation-feed.ts` `src/composer/composer.ts` `modules/chat-text/*` `src/components/chat-list.tsx` `src/diagnostics/scroll-watch.ts` `modules/chat-list/*` `src/browser/link-actions.ts` `src/chat/entry-text.ts` `e2e/lib/transcript.sh` `e2e/lib/long-transcript.py` `e2e/lib/watcher.py`
#
# The read-only Chat View in the Surface's place, against a sandboxed Muxify on
# this Mac, the dev Host (see e2e/sandbox.sh). It needs a Host CLI with the
# `conversation` capability (desktop 01, 02 and 03):
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     scripts/ios-sim run iphone -- bash e2e/chat-view.sh
#
# Topic Ship has one Session. Its Window 0 has two Panes: Pane A runs the fake
# `claude` with a copy of the Claude Code fixture Transcript (e2e/lib/transcript.sh),
# and Pane B runs the shell.
#
#   1  Ship opens in the Chat View: the last fixture text is on screen and the
#      Header offers the Terminal View
#   2  the Chat View's Pane Swipe waits for the Back Swipe (the app's edge pop
#      report, as in back-swipe.sh). A Pane Swipe left shows Pane B in its
#      Terminal View with no view icon. On return to Pane A, its Status counts
#      from the Transcript.
#   3  a user line and an assistant line that the suite appends show within 3 s,
#      and the view stays at the bottom
#   4  the Composer docked under the Chat View sends its text into Pane A with
#      one Enter, the text shows at once as a Pending Message until the
#      Transcript has it, and the keyboard covers neither the Composer nor the
#      last row
#   5  an assistant line of 5 KB, which the Host cuts at 4 KiB, shows whole,
#      to its last word, with no "Show all", and with the keyboard up a Send
#      after it shows its Pending Message on screen
#   5b with Scroll logging on, the saved Log of the launch has the Chat View's
#      drag lines and the scroll that the Send asked for, and no row text
#   6  a long press on a word opens the system Copy menu, which stays when a
#      row comes, a drag sideways then is no Pane Swipe, a markdown link
#      opens its app, also with the keyboard up, which then goes down, a long
#      press on a link opens its Link Menu and no
#      selection, Copy Link puts the URL on the clipboard with the Note "Link
#      copied", and a code block's Copy button puts its code, with no fence,
#      on the clipboard
#   6b scrolled up, left with Back and opened again, the Chat View shows the
#      rows it showed, and the Scroll log has no jump with no cause
#   7  on a screen wider than the reading column (the phone on its side), a
#      drag at the side scrolls the Chat View
#
# Jest proves the rest of the Chat View: the "↓ 3 new" pill, the switch to the
# Terminal View and back, the Grip action, the Draft
# that both views share, Send off while the Status is blocked
# (src/components/chat-view.test.tsx, src/hooks/use-pane-view.test.tsx,
# src/lib/chat-view-option.test.ts, src/composer/composer-panel.test.tsx,
# src/chat/send-off.test.ts), Unread on visit in the Chat View
# (src/tmux/attach.test.ts), Show all and a sub-agent's row
# (src/components/chat-view.test.tsx). e2e/unread-on-visit.sh takes a visit to
# the Mac, and e2e/sub-agents.sh opens a sub-agent's chat from a real Host.
#
# Topic Probe has one Pane with 40 plain rows (seed_probe), for the native list of ADR 0072:
#
#   9  with the keyboard up, the Agent starts a turn (a text and a Bash tool
#      that runs) and the user opens its tool row. A slow pan of 70 points
#      lifts the list just off the bottom, with a row to read above the open
#      tool row. Then the tool's result of 40 lines comes into the open row,
#      and the answer after it: the row to read does not move, and the Scroll
#      log has no jump with "cause: no cause seen". A tap that folds the tool
#      row does not move it either. A tap on the tool row puts the keyboard
#      down, and the folded row's head has the same space above and under it.
#   9b still scrolled up, the Agent asks for an Approval: the pill says
#      "Approval waiting ↓", and the row to read does not move, as the card
#      comes in the Bottom Slot after the last row. The pill shows the card,
#      and its "Allow once" answers the Approval.
#
# Topic Long has one Pane with a Transcript of 604 Entries
# (e2e/lib/long-transcript.py): the Host sends the last 200 when it opens.
#
#   8  a scroll to the top brings the older pages in above until Entry 0 shows,
#      and the row in view when a page comes does not move by more than a row.
#      A status-bar tap does not move the list, and with nothing new the ↓
#      button takes it back to the end.
#
# MUXIFY_E2E_LONG=1 runs step 8 only, and MUXIFY_E2E_PROBE=1 runs step 9 only.
# With MUXIFY_E2E_BASELINE=1 too, it traces a scroll up Long's Scrollback instead, for page.trace's baseline.
# With `--no-conversation` it runs only the last check, which wants a Host CLI
# without `conversation` (the one in /Applications/Muxify.app, run as a separate
# process and never the app itself): Pane A opens in the Terminal View with no icon.
#
# ⇧⌘C is checked on the iPad by e2e/chat-view-keys.sh.
#
# MUXIFY_E2E_SHOTS=<folder> saves a screenshot of step 4, the docked Composer
# with the keyboard up, as <folder>/chat-composer.png, and of step 8 as
# <folder>/chat-older.png (the progress line at the top, when a look caught it).
#
# With MUXIFY_E2E_TRACE, step 8 records page.trace (60 s from the answer of the
# first older page, on the scroll to Entry 0).
#
# MUXIFY_E2E_TRACE=<folder> records step 1 (the tap on Ship to its first row)
# with Instruments (Time Profiler and Hangs, as ADR 0041 measured) into
# <folder>/open.trace, and prints what e2e/lib/trace-summary.py says about it.
# With MUXIFY_E2E_BASELINE=1 the suite opens Ship and ends after step 1: run it
# on an app from the commit before the Chat View (it has none), where Pane A
# shows its Terminal View, for the baseline. With MUXIFY_E2E_PERF=1 it opens
# Ship and makes a switch to the Terminal View and back, and nothing else, and
# MUXIFY_E2E_TRACE records the two switches into <folder>/switch.trace.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/lib/open-settled.sh"
. "$HERE/lib/host-cli-answer.sh"
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
NO_CONVERSATION=0
[ "${1:-}" != --no-conversation ] || NO_CONVERSATION=1
BASELINE=${MUXIFY_E2E_BASELINE:-0}

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

# Writes the whole screen's tree to $SNAPSHOT. A snapshot taken while the screen moves can fail, so it tries again.
snap_once() {
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$SNAPSHOT" 2>/dev/null \
    && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 15 "a snapshot of the screen" snap_once; }

# Every text and label on the last snapshot, one a line.
texts() {
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    for key in ("label", "text", "value"):
        if n.get(key):
            print(n[key])
PY
}
shows() { snap && texts | grep -qF -- "$1"; }
exists() { agent-device is exists "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }

# Waits up to $2 seconds (10 by default) for the shell test $1 to hold.
until_true() { wait_until "${2:-10}" "$1" eval "$1"; }

# Where each node of the last snapshot is, one a line.
layout() {
  python3 - "$SNAPSHOT" <<'PY' 2>/dev/null
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    r = n.get("rect") or {}
    print(n.get("label") or n.get("identifier") or "", *(int(r.get(k, 0)) for k in ("x", "y", "width", "height")))
PY
}
# Holds when a new snapshot has every node where the last one had it: a scroll's momentum or an animation ended.
# It leaves the new snapshot in $SNAPSHOT.
settled() {
  local before
  before=$(layout)
  snap && [ "$(layout)" = "$before" ]
}

# Home to the Terminal Screen of Topic $1, Ship by default.
open_ship() {
  local topic=${1:-Ship}
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  OPENED=$(now_ms)
  local out
  # The wait below decides: an open can report an error and still open the app. The error goes to the log.
  out=$(agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch 2>&1) || echo "the open said: $out"
  agent-device wait 'label="Home view"' 25000 "${DEVICE_ARGS[@]}" >/dev/null || { shot no-dev-host; fail "no Dev Host"; }
  agent-device wait "label=\"Topic $topic\"" 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Topic $topic on Home"
  [ "$topic" != Ship ] || trace_start open
  agent-device press "role=button label=\"Topic $topic\"" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
}

TRACE_PID=
TRACE_NAME=
# Instruments on the app, for $2 seconds (12 by default) from here. The recorder needs a moment to attach.
trace_start() {
  [ -n "${MUXIFY_E2E_TRACE:-}" ] || return 0
  mkdir -p "$MUXIFY_E2E_TRACE"
  rm -rf "$MUXIFY_E2E_TRACE/$1.trace"
  TRACE_NAME=$1
  # By process id: xctrace finds no process by the bundle id.
  local pid
  pid=$(xcrun simctl spawn "$DEVICE" launchctl list | awk -v app="UIKitApplication:$APP" 'index($3, app) == 1 && $1 != "-" { print $1; exit }')
  xcrun xctrace record --template 'Time Profiler' --instrument Hangs --device "$DEVICE" --attach "$pid" \
    --time-limit "${2:-12}s" --output "$MUXIFY_E2E_TRACE/$1.trace" >"$MUXIFY_E2E_TRACE/$1.log" 2>&1 &
  TRACE_PID=$!
  wait_until 15 "xctrace to start recording $1" recording || echo "note: xctrace did not start recording $1"
}
# Whether xctrace records: its bundle gets a run when the recording starts. An xctrace that ended records nothing more.
recording() {
  compgen -G "$MUXIFY_E2E_TRACE/$TRACE_NAME.trace/*.run" >/dev/null || ! kill -0 "$TRACE_PID" 2>/dev/null
}
# Waits for the recording to end, and says what the main thread did in it.
trace_stop() {
  [ -n "$TRACE_PID" ] || return 0
  wait "$TRACE_PID" 2>/dev/null
  TRACE_PID=
  echo "trace $TRACE_NAME: $(python3 -I "$HERE/lib/trace-summary.py" "$MUXIFY_E2E_TRACE/$TRACE_NAME.trace")"
}

# A one-finger drag: where it starts, how far it goes, how long. It returns when the screen stops moving.
drag() {
  agent-device gesture pan "$1" "$2" "$3" "$4" "${5:-300}" "${DEVICE_ARGS[@]}" >/dev/null || fail "pan failed at $1 $2"
  wait_until 10 "the screen to stop moving after a drag" settled
}

# The active Pane's index and the Window's Zoom, as `index zoomed`.
window_now() { tmux display-message -p -t "$(tmux display-message -p -t "$PANE_A" '#{window_id}')" '#{pane_index} #{window_zoomed_flag}'; }

# The app's Settings for this run: the Chat View and Scroll logging on (both are off by default), and the Board tab.
python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
settings["openInChatView"] = True
settings["scrollLogging"] = True
json.dump(settings, open(path, "w"))
PY

seed_ship || fail "could not seed Ship"
TEXT=$(last_assistant_text)

# The top and the height of the first node on the last snapshot whose label is $1, as `y height`.
row_top() {
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    r = n.get("rect") or {}
    if n.get("label") == sys.argv[2] and r:
        print(int(r["y"]), int(r["height"])); break
PY
}
# Flicks up, toward older rows, until the label $1 is on screen: at most $2 batches of four quick flicks. A flick goes
# a few screens on its momentum, and the screen is read once a batch: one slow drag a screen, with a read after each,
# made a scroll through 1,000 Entries take 4 minutes. The flicks start under the top of the list, where the
# "Loading earlier messages…" Banner shows while a page is on its way: a flick that starts on the Banner does not
# move the list.
fling_up_to() {
  local batch
  for batch in $(seq "${2:-40}"); do
    shows "$1" && return 0
    agent-device swipe 200 300 200 750 --count 4 --pause-ms 150 "${DEVICE_ARGS[@]}" >/dev/null 2>&1
    wait_until 10 "the screen to stop moving after the flicks" settled
  done
  shows "$1"
}
# The pids of the Host Server that the sandbox's sshd started (the stub and the CLI): each `muxify server`
# whose environment has the sandbox's TMUX_TMPDIR. Never a process of the Muxify the user works in.
sandbox_server() {
  local pid found=
  for pid in $(pgrep -f "muxify.* server"); do
    ps eww -p "$pid" 2>/dev/null | grep -qE "TMUX_TMPDIR=($MUXIFY_E2E_ROOT|$(cd "$MUXIFY_E2E_ROOT" && pwd -P))( |$)" && found="$found $pid"
  done
  [ -n "$found" ] && echo $found
}
shot() {
  [ -n "${MUXIFY_E2E_SHOTS:-}" ] || return 0
  mkdir -p "$MUXIFY_E2E_SHOTS"
  agent-device screenshot "$MUXIFY_E2E_SHOTS/$1.png" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || echo "no screenshot $1"
}

# Holds when the keyboard is up and the screen does not move.
keyboard_still() {
  settled && python3 -c 'import json, sys; sys.exit(not any(n.get("type") == "Keyboard" for n in json.load(open(sys.argv[1]))["data"]["nodes"]))' "$SNAPSHOT"
}

LOGS="$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-logs"
# The scroll lines of this launch from a minute before this step, one a line, as the Log keeps them.
scroll_lines() {
  python3 - "$LOGS" "$STEP_START_MS" <<'PY'
import json, pathlib, sys
for file in sorted(pathlib.Path(sys.argv[1]).glob("*.jsonl")):
    for line in file.read_text().splitlines():
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if record.get("kind") == "entry" and record.get("tag") == "scroll" and record.get("at", 0) >= int(sys.argv[2]):
            print(record["text"])
PY
}
# The first row of Probe on the last snapshot that is whole inside the band from y=$1 to y=$2, as `name y`; with a
# name as $3, that row's y. A row of Probe is a PROBE-ROW or the turn's first text.
probe_row() {
  python3 - "$SNAPSHOT" "$1" "$2" "${3:-}" <<'PY'
import json, re, sys
top, bottom, name = int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
row = re.compile(r"PROBE-ROW-\d+ a row to read|PROBE-TURN-1 I read the build log\.")
rows = {}
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    r = n.get("rect")
    text = next((n[k] for k in ("label", "value", "text") if row.fullmatch(str(n.get(k) or ""))), None)
    # In a tree that agent-device reads through XCTest, the cell round a text has its label too: the text is the least tall.
    if text and r and (text not in rows or r["height"] < rows[text]["height"]):
        rows[text] = r
if name in rows:
    print(int(rows[name]["y"]))
for text, r in rows.items() if not name else ():
    if r["y"] >= top and r["y"] + r["height"] <= bottom:
        print(text.replace(" ", "_"), int(r["y"])); break
PY
}
# The centre of the head of Probe's tool row on the last snapshot, as `x y`.
tool_head() { tool_row centre; }
# How far the head of Probe's tool row is from the text before it and from the answer after it, as `above under`.
card_gaps() { tool_row gaps; }
# When agent-device reads the tree through XCTest, a whole row has the label of what is in it, and the middle of an
# open card is its result. So the head is the card's first wide button, and a text is the smallest element that has it.
tool_row() {  # $1 = centre | gaps
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = [n for n in json.load(open(sys.argv[1]))["data"]["nodes"] if n.get("rect")]
def rects(prefix):
    return [n["rect"] for n in nodes if str(n.get("label") or n.get("value") or "").startswith(prefix)]
def text(prefix):
    return min(rects(prefix), key=lambda r: r["height"], default=None)
card = next(iter(rects("Bash make build")), None)
if card is None:
    sys.exit(1)
buttons = [n["rect"] for n in nodes if n.get("type") == "Button" and n["rect"]["width"] > card["width"] / 2
           and card["y"] - 1 <= n["rect"]["y"] < card["y"] + card["height"]]
head = min(buttons, key=lambda r: r["y"], default=None)
if head is None:
    sys.exit(1)
if sys.argv[2] == "centre":
    print(int(head["x"] + head["width"] / 2), int(head["y"] + head["height"] / 2))
else:
    before, after = text("PROBE-TURN-1 "), text("PROBE-TURN-4 ")
    if before and after:
        print(round(head["y"] - before["y"] - before["height"]), round(after["y"] - head["y"] - head["height"]))
PY
}
# Holds when the keyboard is down and the screen does not move.
keyboard_down() {
  settled && python3 -c 'import json, sys; sys.exit(any(n.get("type") == "Keyboard" for n in json.load(open(sys.argv[1]))["data"]["nodes"]))' "$SNAPSHOT"
}
# How far the row $probe_name is from $probe_y on a new snapshot, in points; empty when it left the screen.
probe_moved() {
  snap
  local y
  y=$(probe_row 0 0 "$probe_name")
  [ -n "$y" ] && echo $(( y > probe_y ? y - probe_y : probe_y - y ))
}

# escape date: 2026-12-14
# escape bug: scrolled up with the keyboard up, an Agent turn moves the rows the user reads
# escape found: user
# escape layer: e2e
# escape state: fixed
probe_steps() {
  echo "== 9  scrolled up with the keyboard up, a tool row that grows or folds does not move the row the user reads"
  seed_probe 40 || fail "could not seed Probe"
  open_ship Probe
  agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View for Probe"
  until_true 'shows "PROBE-ROW-40 a row to read"' 10 || fail "the 40 rows of Probe did not come"
  until_true 'open_settled "$OPENED"' 10 || fail "the open did not settle: the app's Log has no keyboard that came and went"
  agent-device press 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come up over Probe"
  # The band of the list above the docked Composer: from under the Header to the Composer's top.
  read -r band_top band_bottom <<<"$(python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
field = next(n["rect"] for n in nodes if n.get("identifier") == "composer-input")
print(140, int(field["y"]) - 60)
PY
)"
  [ -n "${band_bottom:-}" ] || fail "no docked Composer over Probe"
  STEP_START_MS=$(now_ms)
  # The Agent starts a turn: a text, and a Bash tool that runs. The user opens the tool row at the bottom.
  probe_turns start
  until_true 'snap && tool_head >/dev/null' 10 || fail "no tool row \"Bash make build\" after the tool use"
  exists 'id="chat-list-native"' || fail "the native list does not draw Probe"
  # shellcheck disable=SC2046
  agent-device press $(tool_head) "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  until_true 'shows "PROBE_FLAG_24=on"' 10 || fail "a tap on the tool row did not open it: its call does not show"
  # The tap also put the keyboard down, as a tap anywhere on the list does. Up again for the rest of the step.
  wait_until 5 "the keyboard down after a tap on the tool row" keyboard_down || fail "a tap on the tool row left the keyboard up"
  echo "ok: a tap on the tool row's head put the keyboard down"
  agent-device press 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come up again over Probe"
  wait_until 10 "Probe to stop moving after the open" settled || fail "Probe did not stop moving after the tool row opened"
  # The jumps that count are the turn's, from here: the keyboard that went down and came up moved the list too.
  STEP_START_MS=$(now_ms)
  # A slow pan of 70 points: the list stops just off the bottom, with the open tool row in view under the row to read.
  drag 200 "$((band_top + 40))" 0 70 1500
  until_true 'scroll_lines | grep -q "left the bottom"' 5 || { scroll_lines | tail -20; fail "the pan did not lift the list off the bottom"; }
  snap
  read -r probe_name probe_y <<<"$(probe_row "$band_top" "$band_bottom")"
  [ -n "${probe_y:-}" ] || { layout | grep PROBE | head; fail "no whole row of Probe in the band $band_top to $band_bottom after the pan"; }
  probe_name=${probe_name//_/ }
  tool_head >/dev/null || fail "the open tool row left the screen in the pan"
  # The tool's result of 40 lines comes into the open row, which grows by about 700 points, and then the answer.
  probe_turns end
  until_true 'shows "1 new"' 10 || { texts | grep -i new; fail "the pill does not say 1 new after the answer"; }
  wait_until 10 "Probe to stop moving after the result" settled || fail "Probe did not stop moving after the result"
  moved=$(probe_moved)
  jumps=$(scroll_lines | grep -E "^chat .* jump .*no cause seen")
  [ -n "$moved" ] || fail "\"$probe_name\" left the screen when the open tool row got its result: it was at y=$probe_y"
  [ "$moved" -le 2 ] || fail "\"$probe_name\" moved $moved points from y=$probe_y when the open tool row got its result"
  [ -z "$jumps" ] || { echo "$jumps"; fail "the list jumped with no cause when the open tool row got its result"; }
  echo "ok: \"$probe_name\" stayed at y=$probe_y when the open tool row under it got 40 lines"
  # The user folds the tool row again: the row to read stays. Rows after it first, so the list has more content
  # under the row than the view: else the fold leaves the offset past the bottom, and UIKit moves the rows down.
  local i
  for i in $(seq 8); do probe_append assistant "PROBE-AFTER-$i a row after the turn"; done
  until_true 'shows "9 new"' 10 || { texts | grep -i new; fail "the pill does not say 9 new after 8 more rows"; }
  wait_until 10 "Probe to stop moving after the rows" settled || fail "Probe did not stop moving after the rows"
  moved=$(probe_moved)
  [ -n "$moved" ] && [ "$moved" -le 2 ] || fail "\"$probe_name\" moved from y=$probe_y when 8 rows came under it: ${moved:-off the screen}"
  tool_head >/dev/null || fail "the head of the open tool row left the screen"
  # The tap of the fold would put the keyboard down too, and the keyboard moves the list for a moment as it goes.
  # So a tap between two rows puts it down first, and the jumps count from after it. Not on a row's text: under
  # load the tap can be a long press, which selects a word.
  agent-device press 60 "$((probe_y - 4))" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 5 "the keyboard down after a tap between rows" keyboard_down || fail "a tap between two rows left the keyboard up"
  STEP_START_MS=$(now_ms)
  moved=$(probe_moved)
  [ -n "$moved" ] && [ "$moved" -le 2 ] || fail "\"$probe_name\" moved from y=$probe_y when the keyboard went down: ${moved:-off the screen}"
  # shellcheck disable=SC2046
  agent-device press $(tool_head) "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  # The call shows only while the row is open, and it stays on the screen: the result under it may not.
  until_true '! shows "PROBE_FLAG_24=on"' 10 || fail "a tap on the open tool row did not fold it"
  wait_until 10 "Probe to stop moving after the fold" settled || fail "Probe did not stop moving after the fold"
  moved=$(probe_moved)
  [ -n "$moved" ] && [ "$moved" -le 2 ] || fail "\"$probe_name\" moved from y=$probe_y when the tool row folded: ${moved:-off the screen}"
  scroll_lines | grep -E "^chat .* jump .*no cause seen" && fail "the list jumped with no cause when the tool row folded"
  # The card's padding is the same above and under its head. Between the head and the text before it are 6 of the
  # text row and 3 of the card's margin; between it and the answer after it, 3 of the margin, 6 of the answer row
  # and 6 above the answer's first block, as `marginTop` gave every block of `ChatMarkdown`.
  read -r above under <<<"$(card_gaps)"
  [ -n "${under:-}" ] || { layout | grep PROBE | head; fail "no text row above and under the folded tool row"; }
  local top=$((above - 9)) bottom=$((under - 15))
  [ "$top" -ge 7 ] && [ "$top" -le 9 ] && [ "$bottom" -ge 7 ] && [ "$bottom" -le 9 ] \
    || fail "the folded tool row's card has $top points of padding above its head and $bottom under it, not 8 and 8"
  echo "ok: the folded tool row's card has $top points of padding above its head and $bottom under it"
  echo "ok: \"$probe_name\" stayed at y=$probe_y when the tool row under it folded, and the Scroll log has no jump with no cause"
  # Step 9b reads with the keyboard up, as the turn came.
  agent-device press 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come up again before the Approval"
  probe_card
}

# Step 9b: the Agent asks for an Approval while the user reads scrolled up. The suite runs `muxify agent approval`
# as the Claude Code hook does, for Probe's Pane, and Allow once on the card ends it.
probe_card() {
  echo "== 9b scrolled up, an Approval card that comes does not move the row the user reads"
  snap
  read -r probe_name probe_y <<<"$(probe_row "$band_top" "$band_bottom")"
  exists 'id="chat-new"' || fail "the list is not scrolled up before the Approval: no \"new\" pill"
  [ -n "${probe_y:-}" ] || { layout | grep PROBE | head; fail "no whole row of Probe in the band $band_top to $band_bottom before the Approval"; }
  probe_name=${probe_name//_/ }
  STEP_START_MS=$(now_ms)
  local card="$MUXIFY_E2E_ROOT/probe-card"
  CONVERSATION_ID=$PROBE_CONVERSATION_ID python3 -I "$HERE/lib/approval-payload.py" tool "$PROBE_TRANSCRIPT" "$MUXIFY_E2E_ROOT/Probe" "touch $card" >"$card.json"
  rm -f "$card.exit"
  ( TMUX_PANE=$PANE_PROBE muxify agent approval --agent claude --timeout 60 <"$card.json" >"$card.out" 2>"$card.err"
    echo $? >"$card.exit" ) &
  until_true 'exists "id=\"chat-approval-waiting\""' 10 || { cat "$card.err"; fail "no \"Approval waiting\" pill after the Approval came"; }
  wait_until 10 "Probe to stop moving after the card" settled || fail "Probe did not stop moving after the card came"
  moved=$(probe_moved)
  jumps=$(scroll_lines | grep -E "^chat .* jump .*no cause seen")
  [ -n "$moved" ] || fail "\"$probe_name\" left the screen when the card came: it was at y=$probe_y"
  [ "$moved" -le 2 ] || fail "\"$probe_name\" moved $moved points from y=$probe_y when the card came"
  [ -z "$jumps" ] || { echo "$jumps"; fail "the list jumped with no cause when the card came"; }
  echo "ok: \"$probe_name\" stayed at y=$probe_y when the Approval card came under it"
  # The pill takes the user to the card, and its button answers the Approval.
  agent-device press 'id="chat-approval-waiting"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  until_true '! exists "id=\"chat-approval-waiting\""' 10 || fail "the \"Approval waiting\" pill stayed after a tap"
  wait_until 10 "Probe to stop moving at the card" settled || fail "Probe did not stop moving after the pill"
  agent-device press 'id="approval-option-allow"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 10 "the Approval to end" [ -f "$card.exit" ] || fail "Allow once on the card did not answer the Approval"
  grep -q '"behavior":"allow"' "$card.out" || fail "the Approval printed '$(cat "$card.out")'"
  echo "ok: the pill showed the card, and its Allow once answered the Approval"
}

long_steps() {
  seed_long || fail "could not seed Long"
  if [ "$BASELINE" = 1 ]; then
    # The baseline for page.trace, on an app from before the Chat View: Long in its Terminal View, the same
    # 60 seconds of trace with a scroll up the Scrollback.
    echo "== 8  baseline: a scroll up Long's Scrollback in the Terminal View"
    open_ship Long
    agent-device wait 'role="text-view" editable=true' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Long has no Terminal View"
    wait_until 10 "Long's Terminal View to stop moving" settled || fail "Long's Terminal View did not stop moving"
    trace_start page 60
    local pass
    for pass in $(seq 40); do agent-device scroll up 0.7 "${DEVICE_ARGS[@]}" >/dev/null 2>&1; done
    trace_stop
    return
  fi
  echo "== 8  older Entries come in above on a scroll to the top"
  open_ship Long
  agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Long has no Chat View"
  until_true 'shows "LONG-LAST the last answer"' 10 || fail "the last Entry of Long is not on screen"
  # The step stops the Host Server by its PID, so it waits until an install of the Host CLI cannot start a new one.
  host_cli_settled
  # Entry 404 is the oldest of the 200 that the Host sent: a Bash call, whose row with its result says
  # "Bash echo LONG-404, 13 B". The sandbox's Host Server holds still while the list reaches it, so the
  # page before it is on its way, with its progress line, when the suite looks.
  local server y0 h0 y1 moved first
  server=$(sandbox_server) || fail "no Host Server of the sandbox runs"
  kill -STOP $server
  fling_up_to "Bash echo LONG-404, 13 B" 20 || { kill -CONT $server; snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "a scroll up did not reach the oldest row held"; }
  # The ask goes when the oldest row mounts, which can come a moment after the scroll that reached it.
  if until_true 'exists "id=\"chat-reading\""' 10; then
    shot chat-older
    echo "the progress line shows at the top while the page is on its way"
  else
    kill -CONT $server; fail "no progress line at the top while the page is on its way"
  fi
  snap
  read -r y0 h0 <<<"$(row_top "Bash echo LONG-404, 13 B")"
  # From the page's answer on: it mounts, and two more come on the scroll to Entry 0. A longer trace
  # than 60 s can hang xctrace as it stops.
  trace_start page 60
  kill -CONT $server
  until_true '! exists "id=\"chat-reading\""' 15 || fail "the page before Entry 404 did not come"
  # The page mounts above the row in view and the list keeps the row's place: measure when nothing moves.
  wait_until 10 "the list to stop moving after the page" settled || fail "the list did not stop moving after the page came"
  read -r y1 _ <<<"$(row_top "Bash echo LONG-404, 13 B")"
  [ -n "${y0:-}" ] && [ -n "${y1:-}" ] || fail "the row of Entry 404 left the screen when the page came"
  moved=$(( y1 > y0 ? y1 - y0 : y0 - y1 ))
  echo "the row of Entry 404 moved $moved points (one row is $h0) as the page came"
  [ "$moved" -le "$h0" ] || fail "the row in view moved by more than one row: $moved points"
  # A status-bar tap once took the list to Entry 0 at once, through every older page. Now it moves nothing.
  agent-device press 201 8 "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  # absence: a scroll to the top starts within a frame of the tap, and the pages it pulls in take about a second.
  sleep 1.5
  wait_until 10 "the list to stop moving after the status-bar tap" settled || fail "the list did not stop moving after the status-bar tap"
  shows "Bash echo LONG-404, 13 B" || fail "a status-bar tap moved the list away from the row in view"
  echo "a status-bar tap leaves the row in view where it was"
  # On to Entry 0, two more pages. A flick stops at the top while a page is on its way, so the next batch starts again.
  fling_up_to "LONG-0 the first message" 60
  shows "LONG-0 the first message" || fail "Entry 0 is not on screen after a scroll to the top"
  trace_stop
  # Nothing new came while the list was up, and the way back to the end is there all the same.
  until_true 'exists "id=\"chat-end\""' 5 || fail "no ↓ button to the end, scrolled up with nothing new"
  agent-device press 'id="chat-end"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  until_true 'shows "LONG-LAST the last answer"' 15 || fail "the ↓ button did not take the list to the end"
  until_true '! exists "id=\"chat-end\""' 5 || fail "the ↓ button stayed at the end"
  echo "ok: Entry 0 is on screen, the row in view stayed when its page came, and ↓ goes back to the end"
}

if [ "${MUXIFY_E2E_PROBE:-0}" != 0 ]; then
  probe_steps
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  echo "PASS"
  exit 0
fi

if [ "${MUXIFY_E2E_LONG:-0}" != 0 ]; then
  long_steps
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  echo "PASS"
  exit 0
fi

if [ "$NO_CONVERSATION" = 1 ]; then
  echo "== a Host CLI without conversation"
  open_ship
  agent-device wait 'id="topic-title"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Ship did not attach"
  agent-device wait 'role="text-view" editable=true' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Terminal View is not there"
  # absence: no Chat View and no view icon come in the 4 s after the Terminal View shows.
  sleep 4
  exists 'id="chat-view"' && fail "the Chat View shows with no conversation feed"
  exists 'label="Terminal View"' && fail "a Header icon shows with no conversation feed"
  exists 'label="Chat View"' && fail "a Header icon shows with no conversation feed"
  echo "ok: Pane A opens in the Terminal View with no icon"
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  echo "PASS"
  exit 0
fi

[ -n "$TEXT" ] || fail "the Host reads no assistant Entry from the Transcript"
tmux select-pane -t "$PANE_A"

if [ "$BASELINE" = 1 ]; then
  echo "== baseline: Ship opens in the Terminal View"
  open_ship
  agent-device wait 'role="text-view" editable=true' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Surface never came"
  trace_stop
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  echo "PASS"
  exit 0
fi

echo "== 1  Ship opens in the Chat View"
open_ship
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View"
until_true 'shows "$TEXT"' 10 || fail "the last assistant text '$TEXT' is not on screen"
until_true 'exists "label=\"Terminal View\""' 5 || fail "the Header has no Terminal View icon"
# The Chat View moves up and back with the keyboard of the open: a swipe then is lost.
until_true 'open_settled "$OPENED"' 10 || fail "the open did not settle: the app's Log has no keyboard that came and went"
echo "ok: the Chat View shows '$TEXT', and the Header offers the Terminal View"
trace_stop

if [ "${MUXIFY_E2E_PERF:-0}" = 1 ]; then
  echo "== perf: the two switches"
  trace_start switch 14
  agent-device press 'label="Terminal View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  agent-device wait 'label="Chat View"' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Header did not offer the Chat View"
  agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  agent-device wait 'label="Terminal View"' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Header did not offer the Terminal View again"
  trace_stop
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  echo "PASS"
  exit 0
fi

echo "== 2  Pane Swipe and the held Pane's Status"
until_true 'shows "Claude Code · working · "' 5 || fail "Pane A does not show working before the swipe"
# modules/diagnostics/ios/EdgePopReport.swift: the Chat View's pan waits for the edge pop (ADR 0102).
EDGE_POP="${MUXIFY_E2E_UI_STATE%/*}/muxify-edge-pop"
until_true 'grep -q "^ChatListView in .* waits$" "$EDGE_POP" 2>/dev/null && ! grep -q " races$" "$EDGE_POP"' 5 \
  || fail "the Chat View's Pane Swipe does not wait for the Back Swipe: $(tr '\n' ';' <"$EDGE_POP" 2>/dev/null)"
drag 320 400 -220 0
until_true '[ "$(window_now)" = "1 1" ]' 5 || fail "a swipe left did not reach Pane B: $(window_now)"
until_true '! exists "id=\"chat-view\"" && exists "role=\"text-view\" editable=true"' 5 || fail "Pane B shows a Chat View"
exists 'id="chat-view"' && fail "Pane B shows a Chat View"
exists 'label="Terminal View"' && fail "Pane B has a view icon"
exists 'label="Chat View"' && fail "Pane B has a view icon"
append_line assistant "SUITE-DONE-WHILE-AWAY" 2400
tmux set -p -t "$PANE_A" @muxify_agent_status done
drag 80 400 220 0
until_true '[ "$(window_now)" = "0 1" ]' 5 || fail "a swipe right did not reach Pane A: $(window_now)"
until_true 'exists "id=\"chat-view\""' 5 || fail "Pane A does not show its Chat View"
exists 'label="Terminal View"' || fail "Pane A's Header has no Terminal View icon"
until_true 'snap && texts | grep -Eq "Claude Code · done · 4[0-9] min ago$"' 10 || fail "Pane A does not date its done Status from the Transcript"
tmux set -p -t "$PANE_A" @muxify_agent_status working
echo "ok: Pane B has no view icon, and Pane A shows when the turn ended while the phone was away"

echo "== 3  appended lines come in at the bottom"
append_user "SUITE-USER-ONE"
append_assistant "SUITE-ASSISTANT-ONE"
until_true 'shows SUITE-USER-ONE && shows SUITE-ASSISTANT-ONE' 3 || fail "the two appended rows did not show within 3 s"
exists 'label="1 new"' && fail "the view says '1 new' at the bottom"
echo "ok: both rows within 3 s, and the view is at the bottom"

echo "== 4  the docked Composer"
OUT="$MUXIFY_E2E_ROOT/pane-a.out"
: >"$OUT"
# Pane A's tty echoes what reaches it: each line that the Composer sends, and its one Enter as \r\n.
tmux pipe-pane -O -t "$PANE_A" "cat >> '$OUT'"
# Holds when Pane A got exactly these lines, each with one Enter, and nothing more.
pane_got() {
  python3 - "$OUT" "$@" <<'PY'
import sys
got = open(sys.argv[1], "rb").read().decode("utf-8", "replace")
sys.exit(0 if got == "".join(line + "\r\n" for line in sys.argv[2:]) else 1)
PY
}
pane_text() { python3 -c 'import sys; print(repr(open(sys.argv[1], "rb").read()))' "$OUT"; }
# Holds when the docked Composer's field holds $1, on a new snapshot.
draft_has() {
  snap && python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
field = [n for n in nodes if n.get("identifier") == "composer-input"]
sys.exit(0 if any(sys.argv[2] in (n.get(key) or "") for n in field for key in ("label", "text", "value")) else 1)
PY
}
exists 'id="composer-input"' || fail "the Chat View has no docked Composer"
agent-device fill 'id="composer-input"' "SUITE-TYPED one" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not type into the docked Composer"
# iOS takes the keyboard down for 2 to 3 s after agent-device types. A press in that time aims at the button's place at
# the bottom of the screen, and lands on the keyboard that has come back.
until_true keyboard_still 10 || fail "the keyboard did not come back after the typing"
agent-device press 'label="Send"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true 'pane_got "SUITE-TYPED one"' 5 || fail "Pane A did not get the text with one Enter: $(pane_text)"
# absence: no second Enter and no second copy of the text reach Pane A in the 1.5 s after the Send.
sleep 1.5
pane_got "SUITE-TYPED one" || fail "Pane A got more after the Send: $(pane_text)"
until_true '! draft_has "SUITE-TYPED one"' 5 || fail "the Draft keeps the text that tmux confirmed"
until_true 'exists "id=\"chat-pending\"" && shows "SUITE-TYPED one" && shows "Sent · waiting for Claude Code"' 5 \
  || fail "the sent text is not a Pending Message that waits for Claude Code"
append_user "SUITE-TYPED one"
until_true '! exists "id=\"chat-pending\"" && shows "SUITE-TYPED one"' 5 || fail "the user bubble did not take the Pending Message's place when the Transcript got the text"
echo "ok: the text reached Pane A with one Enter, showed at once as a Pending Message, and is a bubble when the Transcript has it"

agent-device press 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# The keyboard is up, and it and the Composer on it stopped moving.
wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come up"
python3 - "$SNAPSHOT" <<'PY' || fail "the keyboard covers the docked Composer or the last row"
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
def rect(test):
    n = next((n for n in nodes if test(n)), None)
    return (n or {}).get("rect")
keyboard = rect(lambda n: n.get("type") == "Keyboard")
field = rect(lambda n: n.get("identifier") == "composer-input")
last = rect(lambda n: n.get("identifier") == "chat-status")
print(f"keyboard {keyboard}, composer {field}, last row {last}")
if not (keyboard and field and last):
    sys.exit(1)
sys.exit(0 if field["y"] + field["height"] <= keyboard["y"] and last["y"] + last["height"] <= field["y"] else 1)
PY
if [ -n "${MUXIFY_E2E_SHOTS:-}" ]; then
  mkdir -p "$MUXIFY_E2E_SHOTS"
  agent-device screenshot "$MUXIFY_E2E_SHOTS/chat-composer.png" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no screenshot"
fi
tmux pipe-pane -t "$PANE_A"
echo "ok: with the keyboard up, the docked Composer and the last row are above it"

echo "== 5  a 5 KB answer shows whole"
# The keyboard is still up from step 4. With this answer as the newest row, a Send once showed no Pending Message
# on screen: the list held it, but under the keyboard.
#
# escape date: 2026-12-06
# escape bug: after a 5 KB answer, a message sent from the docked Composer shows no Pending Message
# escape found: full-run
# escape layer: e2e
# escape state: fixed
append_assistant "SUITE-WHOLE-START $(printf 'This adds one step. %.0s' $(seq 250))SUITE-WHOLE-END"
until_true 'shows SUITE-WHOLE-END' 5 || { snap; texts | tail -c 400; echo; fail "the 5 KB answer does not show whole"; }
texts | grep -qF "Show all" && fail "the 5 KB answer still has Show all"
echo "ok: the 5 KB answer shows whole, with no Show all"
agent-device fill 'id="composer-input"' "SUITE-AFTER-LONG" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true 'draft_has SUITE-AFTER-LONG' 5 || fail "could not type into the docked Composer after the 5 KB answer"
until_true keyboard_still 10 || fail "the keyboard did not come back after the typing"
agent-device press 'label="Send"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# shows reads a snapshot, which has only what is on screen: a Pending Message under the keyboard is not in it.
until_true 'exists "id=\"chat-pending\"" && shows SUITE-AFTER-LONG' 5 \
  || fail "a Send after the 5 KB answer shows no Pending Message on screen"
append_user "SUITE-AFTER-LONG"
until_true '! exists "id=\"chat-pending\""' 5 || fail "the user bubble did not take the Pending Message's place"
echo "ok: a Send after the 5 KB answer shows its Pending Message on screen"

echo "== 5b Scroll logging writes the Chat View's scroll lines, and no row text"
STEP_START_MS=$(python3 -c 'import time; print(int(time.time() * 1000) - 60000)')
# The keyboard is up. Start both drags in the transcript above the Composer.
drag 200 200 0 200 || fail "could not drag the Chat View up"
drag 200 400 0 -200 || fail "could not drag the Chat View down"
until_true 'scroll_lines | grep -q "^chat .* drag end at "' 8 || { scroll_lines | tail -20; fail "no drag lines from the Chat View in the saved Log"; }
scroll_lines | grep -q "^chat .* drag begin at " || fail "the saved Log has a drag end but no drag begin"
scroll_lines | grep -q "^chat .* scrollToOffset 0 asked by pending message$" || { scroll_lines | tail -20; fail "the Send's scroll to the bottom has no line"; }
scroll_lines | grep -qE "SUITE-|This adds one step" && fail "a scroll line holds row text"
echo "ok: $(scroll_lines | wc -l | tr -d ' ') scroll lines, with the drags and the Send's scroll, and no row text"

echo "== 6  select and copy text, and open a markdown link"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
open_ship
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View on the second visit"
append_assistant $'Amber violet\n\nSecond block of the message'
append_assistant "[Open test Settings](app-settings:)"
until_true 'shows "Open test Settings"' 10 || fail "the labeled link did not appear"
# Where to press on the two paragraphs, on a new snapshot: sets word_x, word_y, link_x and link_y.
paragraph_points() {
  local points
  snap
  points=$(python3 - "$SNAPSHOT" <<'PY'
import json, sys

nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
for text in ("Amber violet", "Open test Settings"):
    # A text view has its text as the value, or as the label.
    node = next(n for n in nodes if n.get("type") == "TextView" and text in (n.get("value"), n.get("label")))
    rect = node["rect"]
    print(round(rect["x"] + 20), round(rect["y"] + min(10, rect["height"] / 2)), end=" ")
PY
) || return 1
  read -r word_x word_y link_x link_y <<<"$points"
}
paragraph_points || fail "the two selectable paragraphs are not visible"
agent-device longpress "$word_x" "$word_y" 800 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not long press the paragraph"
# The middle of the edit menu item labelled $1, on a new snapshot, or nothing when the menu does not show it.
menu_item_point() {
  snap
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys

for node in json.load(open(sys.argv[1]))["data"]["nodes"]:
    if node.get("label") == sys.argv[2] and (node.get("type") == "MenuItem" or node.get("role") == "_UIEditMenuListViewCell"):
        rect = node["rect"]
        print(round(rect["x"] + rect["width"] / 2), round(rect["y"] + rect["height"] / 2))
        break
PY
}
native_copy_point() { menu_item_point Copy; }
# The labels of the edit menu items on the last snapshot, for a failure message.
menu_labels() {
  python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
print(", ".join(n.get("label") or "?" for n in nodes if n.get("type") == "MenuItem" or n.get("role") == "_UIEditMenuListViewCell"))
PY
}
until_true '[ -n "$(native_copy_point)" ]' 8 || fail "the system Copy menu did not open"
# The edit menu of a message adds Copy Message and Select Text (ADR 0101). The old action sheet of ADR 0050 is not back.
exists 'label="Cancel"' && fail "the old text selection action sheet opened"
# A row that comes while a text shows a selection leaves the selection as it is.
append_assistant "SUITE-WHILE-SELECTED a row that comes"
until_true 'shows "SUITE-WHILE-SELECTED a row that comes"' 10 || fail "the row that came while a text was selected does not show"
[ -n "$(native_copy_point)" ] || fail "a row that came closed the selection"
# The list stayed at the bottom for the new row, so the paragraphs went up.
wait_until 10 "the Chat View to stop moving after the row" settled
paragraph_points || fail "the two selectable paragraphs left the screen when a row came"
# While a text shows a selection, a drag sideways on it is not a Pane Swipe (ADR 0052, D5 of ADR 0072).
window_before=$(window_now)
agent-device gesture pan "$((word_x + 200))" "$word_y" -220 0 300 "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 10 "the screen to stop moving after the drag" settled
[ "$(window_now)" = "$window_before" ] || fail "a drag sideways on a selected text swiped to another Pane: $(window_now)"
exists 'id="chat-view"' || fail "a drag sideways on a selected text left the Chat View"
agent-device press "$((word_x + 48))" "$word_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not tap the other word"
until_true '[ -z "$(native_copy_point)" ]' 5 || fail "the other word did not clear the selection"
agent-device longpress "$word_x" "$word_y" 800 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not select the word again"
until_true '[ -n "$(native_copy_point)" ]' 8 || fail "the system Copy menu did not open again"
read -r copy_x copy_y <<<"$(native_copy_point)"
printf "before Copy" | xcrun simctl pbcopy "$DEVICE" || fail "the simulator pasteboard is not available"
agent-device press "$copy_x" "$copy_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press system Copy"
until_true '[ "$(xcrun simctl pbpaste "$DEVICE")" = Amber ]' 8 || fail "Copy did not give the selected word"
echo "ok: the system Copy menu copied Amber"

# Copy Message copies the whole message, with both blocks, and says so (ADR 0101).
# A press on an item of the edit menu, after a long press on the word: sets nothing, fails the suite when the item does not show.
press_menu_item() {
  agent-device longpress "$word_x" "$word_y" 800 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not select the word for $1"
  until_true '[ -n "$(native_copy_point)" ]' 8 || fail "the edit menu did not open for $1"
  local point
  point=$(menu_item_point "$1")
  [ -n "$point" ] || fail "the edit menu has no $1: $(menu_labels)"
  read -r item_x item_y <<<"$point"
  agent-device press "$item_x" "$item_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press $1"
}
printf "before Copy Message" | xcrun simctl pbcopy "$DEVICE"
press_menu_item "Copy Message"
expected_message=$(printf 'Amber violet\n\nSecond block of the message')
until_true '[ "$(xcrun simctl pbpaste "$DEVICE")" = "$expected_message" ]' 8 || fail "Copy Message did not give the whole message: $(xcrun simctl pbpaste "$DEVICE")"
until_true 'shows "Message copied"' 5 || fail "Copy Message did not show its Note"
echo "ok: Copy Message copied both blocks of the message"

# Select Text opens the whole message in the Show all sheet, and Done closes it.
press_menu_item "Select Text"
until_true 'exists "id=\"whole-entry-sheet\""' 8 || fail "Select Text did not open the Show all sheet"
shows "Second block of the message" || fail "the sheet of Select Text does not show the whole message"
agent-device press 'label="Done"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press Done in the sheet"
until_true '! exists "id=\"whole-entry-sheet\""' 8 || fail "Done did not close the sheet of Select Text"
echo "ok: Select Text opened the whole message in the sheet"

settings_started() {
  xcrun simctl spawn "$DEVICE" launchctl list | awk '$1 ~ /^[0-9]+$/ && $3 ~ /^UIKitApplication:com\.apple\.Preferences(\[|$)/ { found=1 } END { exit !found }'
}
xcrun simctl terminate "$DEVICE" com.apple.Preferences >/dev/null 2>&1 || true
wait_until 5 "iOS Settings stopped before the link tap" eval '! settings_started' || fail "iOS Settings was already running"
agent-device press "$link_x" "$link_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not tap the markdown link"
wait_until 8 "iOS Settings opened from the link" settings_started || fail "the markdown link did not open iOS Settings"
xcrun simctl launch "$DEVICE" "$APP" >/dev/null 2>&1 || fail "could not return to the Chat View"
echo "ok: the labeled link opened iOS Settings"

agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View after iOS Settings"

# escape date: 2026-12-30
# escape bug: with the keyboard up, a tap on a link in the last rows only hides the keyboard
# escape found: user
# escape layer: e2e
# escape state: fixed
# The keyboard that goes down moves the last rows down, and UIKit looks for the link under the tap only after its wait
# for a double tap. So the link must open first.
append_assistant "[Open Settings with keys](app-settings:)"
until_true 'shows "Open Settings with keys"' 10 || fail "the link for the tap with the keyboard up did not appear"
xcrun simctl terminate "$DEVICE" com.apple.Preferences >/dev/null 2>&1 || true
wait_until 5 "iOS Settings stopped before the link tap with the keyboard up" eval '! settings_started' || fail "iOS Settings was already running"
agent-device press 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 10 "the keyboard up and still" keyboard_still || fail "the keyboard did not come up before the link tap"
read -r keys_link_y keys_link_height <<<"$(row_top "Open Settings with keys")"
[ -n "${keys_link_y:-}" ] || fail "the link is not visible with the keyboard up"
agent-device press "$link_x" "$((keys_link_y + keys_link_height / 2))" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not tap the link with the keyboard up"
wait_until 8 "iOS Settings opened from the link with the keyboard up" settings_started || fail "a tap on a link with the keyboard up did not open it"
xcrun simctl launch "$DEVICE" "$APP" >/dev/null 2>&1 || fail "could not return to the Chat View after the link with the keyboard up"
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View after the link with the keyboard up"
wait_until 10 "the keyboard down after the link opened" keyboard_down || fail "the keyboard stayed up after a tap on a link"
[ "$(row_top "Open Settings with keys" | cut -d' ' -f1)" -gt "$keys_link_y" ] || fail "the link did not move as the keyboard went down, so this check proves nothing"
echo "ok: with the keyboard up, one tap on a link opened it, and the keyboard went down"

# A long press on a link opens its Link Menu, and selects nothing (ADR 0100).
append_assistant "Read [the docs](https://example.com/docs) first"
until_true 'shows "Read the docs first"' 10 || fail "the paragraph with the docs link did not appear"
wait_until 10 "the Chat View to stop moving after the link row" settled
snap
read -r menu_link_x menu_link_y <<<"$(python3 - "$SNAPSHOT" <<'PY'
import json, sys

nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
node = next(n for n in nodes if n.get("type") == "TextView" and "Read the docs first" in (n.get("value"), n.get("label")))
rect = node["rect"]
# "Read " is about 40 points wide at the body size: 65 points in is on "the docs".
print(round(rect["x"] + 65), round(rect["y"] + min(10, rect["height"] / 2)))
PY
)" || fail "the paragraph with the docs link is not visible"
# iOS opens the Link Menu after about 0.5 s of hold, and a lift before that is a tap, which opens the page. On a
# loaded Mac the app can see a hold of 0.8 s as a shorter one.
LINK_HOLD_MS=2000
agent-device longpress "$menu_link_x" "$menu_link_y" "$LINK_HOLD_MS" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not long press the docs link"
# The centre of a Link Menu item, from a new snapshot, or nothing.
menu_item_point() {
  snap
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys

for node in json.load(open(sys.argv[1]))["data"]["nodes"]:
    if node.get("label") == sys.argv[2] and node.get("rect"):
        rect = node["rect"]
        print(round(rect["x"] + rect["width"] / 2), round(rect["y"] + rect["height"] / 2))
        break
PY
}
until_true '[ -n "$(menu_item_point "Copy Link")" ]' 8 || fail "a long press on a link opened no Link Menu"
[ -n "$(menu_item_point "Open in Safari")" ] || fail "the Link Menu has no Open in Safari"
exists 'label="Open in Safari" enabled=true' || fail "Open in Safari is off for a web link"
exists 'label="Hide preview"' && fail "the Link Menu shows a preview of the page"
[ -z "$(native_copy_point)" ] || fail "a long press on a link also selected text"
read -r copy_link_x copy_link_y <<<"$(menu_item_point "Copy Link")"
printf "before Copy Link" | xcrun simctl pbcopy "$DEVICE" || fail "the simulator pasteboard is not available"
agent-device press "$copy_link_x" "$copy_link_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press Copy Link"
until_true '[ "$(xcrun simctl pbpaste "$DEVICE")" = https://example.com/docs ]' 8 || fail "Copy Link did not put the URL on the clipboard: $(xcrun simctl pbpaste "$DEVICE")"
until_true 'shows "Link copied"' 5 || fail "Copy Link showed no Note"
echo "ok: a long press on a link opened its Link Menu, and Copy Link copied the URL"

# A link to a Host-only address keeps Open in Safari off: Safari cannot reach it.
append_assistant "Read [the app](http://localhost:3000/) first"
until_true 'shows "Read the app first"' 10 || fail "the paragraph with the localhost link did not appear"
wait_until 10 "the Chat View to stop moving after the localhost row" settled
snap
read -r local_link_x local_link_y <<<"$(python3 - "$SNAPSHOT" <<'PY'
import json, sys

nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
node = next(n for n in nodes if n.get("type") == "TextView" and "Read the app first" in (n.get("value"), n.get("label")))
rect = node["rect"]
print(round(rect["x"] + 65), round(rect["y"] + min(10, rect["height"] / 2)))
PY
)" || fail "the paragraph with the localhost link is not visible"
agent-device longpress "$local_link_x" "$local_link_y" "$LINK_HOLD_MS" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not long press the localhost link"
until_true '[ -n "$(menu_item_point "Copy Link")" ]' 8 || fail "a long press on the localhost link opened no Link Menu"
exists 'label="Open in Safari" enabled=false' || fail "Open in Safari is on for a Host-only link"
read -r copy_link_x copy_link_y <<<"$(menu_item_point "Copy Link")"
agent-device press "$copy_link_x" "$copy_link_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press Copy Link"
until_true '[ "$(xcrun simctl pbpaste "$DEVICE")" = http://localhost:3000/ ]' 8 || fail "Copy Link did not copy the localhost URL: $(xcrun simctl pbpaste "$DEVICE")"
echo "ok: the Link Menu of a Host-only link has Open in Safari off"
CODE=$'make build\nmake test'
append_assistant "$(printf 'The fix:\n\n```sh\n%s\n```' "$CODE")"
until_true 'exists "id=\"code-block-copy\""' 10 || fail "the code block has no Copy button"
printf "before Copy" | xcrun simctl pbcopy "$DEVICE"
agent-device press 'id="code-block-copy"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press the code block's Copy button"
until_true '[ "$(xcrun simctl pbpaste "$DEVICE")" = "$CODE" ]' 8 || fail "the code block's Copy gave \"$(xcrun simctl pbpaste "$DEVICE")\", not its code"
echo "ok: the code block's Copy button copied its code, with no fence"

# escape date: 2026-12-13
# escape bug: a Chat View scrolled up and opened again jumps past the bottom, and the place the user read is lost
# escape found: user
# escape layer: e2e
# escape state: fixed
echo "== 6b a Chat View scrolled up keeps its place when it opens again"
for i in $(seq 40); do append_assistant "SUITE-PLACE-$i a row to scroll past"; done
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
open_ship
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View for the place"
until_true 'shows "SUITE-PLACE-40 a row to scroll past"' 10 || fail "the 40 rows to scroll past did not come"
until_true 'open_settled "$OPENED"' 10 || fail "the open did not settle: the app's Log has no keyboard that came and went"
# The numbers of the SUITE-PLACE rows on the last snapshot, one a line.
places() { texts | sed -nE 's/^SUITE-PLACE-([0-9]+) a row to scroll past$/\1/p' | sort -n | uniq; }
agent-device scroll up 0.5 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not drag the Chat View up"
agent-device scroll up 0.5 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not drag the Chat View up again"
wait_until 10 "the Chat View to stop moving after the drags" settled || fail "the Chat View did not stop moving after the drags"
read_places=$(places)
echo "$read_places" | grep -qx 40 && fail "the drags up did not take the newest row off the screen: rows $(echo $read_places)"
[ -n "$read_places" ] || fail "no SUITE-PLACE row on screen after the drags up"
agent-device press 'id="BackButton"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Topic Ship"' 15000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Back did not show the Topics"
STEP_START_MS=$(now_ms)
agent-device press 'role=button label="Topic Ship"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View when Ship opened again"
# Holds when the rows on screen are the ones the user left: the newest row is still off the screen, and at most two of
# the rows the user left are not on it. The list may go back a point or two off, so a row at an edge can come or go.
same_place() {
  snap || return 1
  local now
  now=$(places)
  ! echo "$now" | grep -qx 40 && [ "$(comm -23 <(echo "$read_places" | sort) <(echo "$now" | sort) | wc -l)" -le 2 ]
}
until_true same_place 10 || fail "the Chat View opened again with rows $(echo $(places)), not rows $(echo $read_places)"
scroll_lines | grep -E "^chat .* jump .*no cause seen" && fail "the Chat View jumped with no cause as it opened again"
echo "ok: the Chat View opened again at rows $(echo $read_places), with no jump"

# escape date: 2026-12-06
# escape bug: on a screen wider than the reading column, a drag at the side does not scroll the Chat View
# escape found: user
# escape layer: e2e
# escape state: fixed
echo "== 7  a drag at the side of a wide screen scrolls the Chat View"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
open_ship
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View for the wide screen"
# A turn while the keyboard of the open comes and goes lays the Chat View out twice: the drag then finds no scroll.
until_true 'open_settled "$OPENED"' 10 || fail "the open did not settle: the app's Log has no keyboard that came and went"
# Landscape right: the Dynamic Island is then at the right edge. At the left edge it takes the drag's touch.
agent-device orientation landscape-right "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not turn the phone on its side"
wait_until 10 "the Chat View to stop moving on its side" settled || fail "the Chat View did not stop moving on its side"
# The scroll area's frame, as `x y width height`.
read -r sx sy sw sh <<<"$(python3 - "$SNAPSHOT" <<'PY'
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    r = n.get("rect") or {}
    if n.get("type") in ("ScrollView", "CollectionView") or n.get("role") == "scroll-area":
        print(int(r["x"]), int(r["y"]), int(r["width"]), int(r["height"])); break
PY
)"
[ -n "${sh:-}" ] || fail "no scroll area in the Chat View on its side"
echo "landscape scroll area $sx $sy $sw $sh"
before=$(layout)
# 30 points from the left edge: outside the 720 point reading column, and outside the 24 point band of the Back Swipe.
drag 30 "$((sy + sh / 4))" 0 "$((sh / 2))" 500
after=$(layout)
agent-device orientation portrait "${DEVICE_ARGS[@]}" >/dev/null 2>&1
[ "$before" != "$after" ] || fail "a drag at x=30 did not scroll the Chat View; its scroll area is $sw points wide at x=$sx"
echo "ok: a drag 30 points from the left edge scrolled the Chat View, whose scroll area is $sw points wide"

probe_steps
long_steps

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
echo "PASS"
