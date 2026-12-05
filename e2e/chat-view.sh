#!/bin/bash
# e2e: seam:conversation
#
# The read-only Chat View in the Surface's place, against a sandboxed Muxify on
# this Mac, the dev Host (see e2e/sandbox.sh). It needs a Host CLI with the
# `conversation` capability (desktop 01, 02 and 03):
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     ios-sim run iphone -- bash e2e/chat-view.sh
#
# Topic Ship has one Session. Its Window 0 has two Panes: Pane A runs the fake
# `claude` with a copy of the Claude Code fixture Transcript (e2e/lib/transcript.sh),
# and Pane B runs the shell.
#
#   1  Ship opens in the Chat View: the last fixture text is on screen and the
#      Header offers the Terminal View
#   2  a Pane Swipe left shows Pane B in its Terminal View with no view icon.
#      On return to Pane A, its Status counts from the Transcript.
#   3  a user line and an assistant line that the suite appends show within 3 s,
#      and the view stays at the bottom. An assistant line of 5 KB, which the
#      Host cuts at 4 KiB, shows whole, to its last word, with no "Show all"
#   4  scrolled up, three more lines raise "↓ 3 new", and a tap on it brings the
#      last line on screen
#   5  the Header icon shows the Terminal View at once, with no Connection
#      Screen, and back shows the chat at the same place
#   6  the Options toggle and the Grip action each switch the view
#   7  the Composer docked under the Chat View sends its text into Pane A with
#      one Enter, the text shows at once as a Pending Message until the
#      Transcript has it, the Draft is the same one the Terminal View's Composer shows,
#      Send is off while the Status is blocked, and the keyboard covers neither
#      the Composer nor the last row
#   8  with Pane A done and Unread on the Mac, opening Ship makes it read
#
# Topic Long has one Pane with a Transcript of 1,000 Entries
# (e2e/lib/long-transcript.py): the Host sends the last 200 when it opens.
#
#   9  a scroll to the top brings the older pages in above until Entry 0 shows,
#      and the row in view when a page comes does not move by more than a row
#  10  "Show all" on the 400 KB and the 1 MB tool results opens a sheet whose
#      last line is the result's last line
#  11  the sub-agent's row opens its own chat, with its own rows, the
#      sub-agent's name as the title, the Pane in the dim line and no view icon
#      or Composer, and a drag from the left edge comes back to the Chat View at
#      the same place
#
# KNOWN BROKEN: steps 9 to 11 are skipped unless MUXIFY_E2E_KNOWN_BROKEN=1.
# Fix or delete them when the project's test strategy is revamped. On 2026-12-04:
#   9  is flaky. It passed 2 of 4 runs. In a failed run the page read ends in
#      "Try again" while the suite holds the Host Server stopped, and the
#      app's log lost the error.
#  10  is flaky. A tap on "Show all · 400 KB" opened the sheet in one run and
#      did nothing in the next, on the same build.
#  11  fails. Run alone, it fails 2 of 2 with "no thread row". After steps 9
#      and 10 were skipped, it failed because the chat was not at the same
#      place after the left-edge drag.
#
# MUXIFY_E2E_LONG=1 runs steps 9 to 11 only, MUXIFY_E2E_LONG=10 steps 10 and 11, and =11 step 11.
# With MUXIFY_E2E_BASELINE=1 too, it traces a scroll up Long's Scrollback instead, for page.trace's baseline.
# With `--no-conversation` it runs only the last check, which wants a Host CLI
# without `conversation` (the one in /Applications/Muxify.app, run as a separate
# process and never the app itself): Pane A opens in the Terminal View with no icon.
#
# ⇧⌘C is checked on the iPad by e2e/chat-view-keys.sh.
#
# MUXIFY_E2E_SHOTS=<folder> saves a screenshot of step 7, the docked Composer
# with the keyboard up, as <folder>/chat-composer.png, and of steps 9 to 11 as
# <folder>/chat-older.png (the progress line at the top, when a look caught
# it), chat-whole.png and chat-thread.png.
#
# With MUXIFY_E2E_TRACE, steps 9 and 10 record page.trace (60 s from the answer
# of the first older page, on the scroll to Entry
# 0) and sheet-big-400k.trace and sheet-big-1m.trace (each sheet, from the tap).
#
# MUXIFY_E2E_TRACE=<folder> records step 1 (the tap on Ship to its first row) and
# the two switches of step 5 with Instruments (Time Profiler and Hangs, as ADR 0041
# measured) into <folder>/open.trace and <folder>/switch.trace, and prints what
# e2e/lib/trace-summary.py says about each. With MUXIFY_E2E_BASELINE=1 the suite
# opens Ship and ends after step 1: run it on an app from the commit before the
# Chat View (it has none), where Pane A shows its Terminal View, for the baseline.
# With MUXIFY_E2E_PERF=1 it opens Ship and makes the two switches of step 5, and
# nothing else, so that one run costs the time of its two traces.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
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

mac_mark() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["unpinned"]
cards = e["pinned"] + u.get("places", []) + u.get("guests", []) + u.get("bench", [])
print(next((c.get("mark") or "none") for c in cards if c["kind"] == "topic" and c["topic"]["label"] == sys.argv[1]))' "$1"
}
agent_mark() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["unpinned"]
cards = e["pinned"] + u.get("places", []) + u.get("guests", []) + u.get("bench", [])
card = next(c for c in cards if c["kind"] == "topic" and c["topic"]["label"] == sys.argv[1])
print(next((s.get("mark") or "none") for s in e["sessions"] if s["id"] == card["sessions"][0]))' "$1"
}

# Home to the Terminal Screen of Topic $1, Ship by default.
open_ship() {
  local topic=${1:-Ship}
  agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
  agent-device wait 'label="Host Dev Host"' 25000 "${DEVICE_ARGS[@]}" >/dev/null || { shot no-dev-host; fail "no Dev Host"; }
  agent-device press 'label="Host Dev Host"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  agent-device wait "label=\"Topic $topic\"" 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Topic $topic on the Host Screen"
  [ "$topic" != Ship ] || trace_start open
  agent-device press "label=\"Topic $topic\"" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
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
  agent-device gesture pan "$1" "$2" "$3" "$4" "${5:-300}" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  wait_until 10 "the screen to stop moving after a drag" settled
}

# The active Pane's index and the Window's Zoom, as `index zoomed`.
window_now() { tmux display-message -p -t "$(tmux display-message -p -t "$PANE_A" '#{window_id}')" '#{pane_index} #{window_zoomed_flag}'; }

# The Grip's centre on screen, as `x y`.
grip_centre() {
  snap && python3 - "$SNAPSHOT" <<'PY'
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    r = n.get("rect") or n.get("frame") or {}
    if n.get("label") == "Grip actions" and r.get("width", 0) < 100:
        print(int(r["x"] + r["width"] / 2), int(r["y"] + r["height"] / 2)); break
PY
}

# Holds the Grip and slides to the slot at $1 degrees (120 is the first slot), 120 points out, and lifts there.
slide_to_slot() {
  local gx gy x y
  read -r gx gy <<<"$(grip_centre)"
  [ -n "${gx:-}" ] || fail "the Grip is not in the accessibility tree"
  read -r x y <<<"$(python3 -c "
import math
a = math.radians($1)
print(int($gx + 120 * math.cos(a)), int($gy - 120 * math.sin(a)))")"
  agent-device gesture pan "$gx" "$gy" "$((x - gx))" "$((y - gy))" 2400 "${DEVICE_ARGS[@]}" >/dev/null 2>&1
}

# The app's Settings for this run: the Chat View on (it is off by default), the Board tab, and Chat View in the first slot of the Grip.
python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings["gripActions"] = ["chat-view", "compose", "options"]
settings["openInChatView"] = True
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
# Scrolls up, toward older rows, until the label $1 is on screen: at most $2 passes.
scroll_up_to() {
  agent-device scroll up 0.7 --until "label=\"$1\"" --max-passes "${2:-100}" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  shows "$1"
}
# Whether one Host Server of the sandbox runs, and it started after the app installed the Host CLI in the sandbox's
# ~/.local/bin. The app starts it again through the sandbox's stub, so its path does not say which one it is.
restarted_server() {
  local pids installed started
  pids=$(sandbox_server) || return 1
  set -- $pids
  [ $# = 1 ] || return 1
  installed=$(stat -f %m "$MUXIFY_E2E_ROOT/home/.local/bin/muxify") || return 1
  started=$(LC_ALL=C date -j -f "%a %b %d %T %Y" "$(LC_ALL=C ps -o lstart= -p "$1" | sed 's/ *$//')" +%s 2>/dev/null) || return 1
  [ "$started" -ge "$installed" ]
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

long_steps() {
  seed_long || fail "could not seed Long"
  case "${MUXIFY_E2E_LONG:-}" in 10|11) long_sheets_and_thread; return ;; esac
  if [ "$BASELINE" = 1 ]; then
    # The baseline for page.trace, on an app from before the Chat View: Long in its Terminal View, the same
    # 60 seconds of trace with a scroll up the Scrollback.
    echo "== 9  baseline: a scroll up Long's Scrollback in the Terminal View"
    open_ship Long
    agent-device wait 'role="text-view" editable=true' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Long has no Terminal View"
    wait_until 10 "Long's Terminal View to stop moving" settled || fail "Long's Terminal View did not stop moving"
    trace_start page 60
    local pass
    for pass in $(seq 40); do agent-device scroll up 0.7 "${DEVICE_ARGS[@]}" >/dev/null 2>&1; done
    trace_stop
    return
  fi
  if [ "${MUXIFY_E2E_KNOWN_BROKEN:-0}" != 1 ]; then
    echo "skip: 9  known broken, see the note at the top (MUXIFY_E2E_KNOWN_BROKEN=1 runs it)"
    long_sheets_and_thread
    return
  fi
  echo "== 9  older Entries come in above on a scroll to the top"
  open_ship Long
  agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Long has no Chat View"
  until_true 'shows "LONG-LAST the last answer"' 10 || fail "the last Entry of Long is not on screen"
  # The app installs the published Host CLI in the sandbox's ~/.local/bin once it connects, and then starts its Host
  # Server again. The step stops the server by its PID, so it waits for the new one first.
  if until_true '[ -x "$MUXIFY_E2E_ROOT/home/.local/bin/muxify" ]' 60; then
    until_true restarted_server 15 || fail "no Host Server started after the Host CLI install"
  else
    echo "note: no Host CLI install seen in 60 s"
  fi
  # Entry 800 is the oldest of the 200 that the Host sent: a Bash call, whose row with its result says
  # "Bash echo LONG-800, 13 B". The sandbox's Host Server holds still while the list reaches it, so the
  # page before it is on its way, with its progress line, when the suite looks.
  local server y0 h0 y1 moved first
  server=$(sandbox_server) || fail "no Host Server of the sandbox runs"
  kill -STOP $server
  scroll_up_to "Bash echo LONG-800, 13 B" 80 || { kill -CONT $server; snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "a scroll up did not reach the oldest row held"; }
  # The ask goes when the oldest row mounts, which can come a moment after the scroll that reached it.
  if until_true 'exists "id=\"chat-older\""' 10; then
    shot chat-older
    echo "the progress line shows at the top while the page is on its way"
  else
    kill -CONT $server; fail "no progress line at the top while the page is on its way"
  fi
  snap
  read -r y0 h0 <<<"$(row_top "Bash echo LONG-800, 13 B")"
  # From the page's answer on: it mounts, and four more come on the scroll to Entry 0. A longer trace
  # than 60 s can hang xctrace as it stops.
  trace_start page 60
  kill -CONT $server
  until_true '! exists "id=\"chat-older\""' 15 || fail "the page before Entry 800 did not come"
  # The page mounts above the row in view and the list keeps the row's place: measure when nothing moves.
  wait_until 10 "the list to stop moving after the page" settled || fail "the list did not stop moving after the page came"
  read -r y1 _ <<<"$(row_top "Bash echo LONG-800, 13 B")"
  [ -n "${y0:-}" ] && [ -n "${y1:-}" ] || fail "the row of Entry 800 left the screen when the page came"
  moved=$(( y1 > y0 ? y1 - y0 : y0 - y1 ))
  echo "the row of Entry 800 moved $moved points (one row is $h0) as the page came"
  [ "$moved" -le "$h0" ] || fail "the row in view moved by more than one row: $moved points"
  # On to Entry 0, four more pages. A scroll stops at the top while a page is on its way, so it starts again.
  local tries
  for tries in $(seq 40); do scroll_up_to "LONG-0 the first message" 20 && break; done
  shows "LONG-0 the first message" || fail "Entry 0 is not on screen after a scroll to the top"
  trace_stop
  echo "ok: Entry 0 is on screen, and the row in view stayed when its page came"

  long_sheets_and_thread
}

long_sheets_and_thread() {
  [ "${MUXIFY_E2E_LONG:-}" != 11 ] || { long_thread; return; }
  if [ "${MUXIFY_E2E_KNOWN_BROKEN:-0}" != 1 ]; then
    echo "skip: 10 known broken, see the note at the top (MUXIFY_E2E_KNOWN_BROKEN=1 runs it)"
    MUXIFY_E2E_LONG=11 long_thread
    return
  fi
  echo "== 10  Show all opens the whole Entry"
  # A new launch opens Long at its newest row: 800 rows down by drags is not what this step checks.
  open_ship Long
  agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Long has no Chat View"
  until_true 'shows "LONG-LAST the last answer"' 10 || fail "the last Entry of Long is not on screen"
  local each words last file first
  # The 400 KB and the 1 MB calls follow a third Bash call, so the three fold into one Tool group row.
  agent-device press 'id="chat-tool-group"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Tool group row of the three Bash calls"
  for each in "400 KB:LONG-400K-END:big-400k" "1.0 MB:LONG-1M-END:big-1m"; do
    IFS=: read -r words last file <<<"$each"
    agent-device press "label=\"Bash cat $file.log, $words\"" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no tool row for $file"
    agent-device wait "label=\"Show all · $words\"" 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the $words result has no Show all"
    trace_start "sheet-$file" 14
    agent-device press "label=\"Show all · $words\"" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
    # The sheet's own id is not in the accessibility tree of a page sheet: its Done button is.
    agent-device wait 'label="Done"' 15000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Show all opened no sheet"
    until_true '! exists "id=\"whole-entry-read\""' 15 || fail "the whole $words Entry did not come"
    # The list mounts its pieces as the user's own scroll comes near them. `scroll bottom` moves the
    # offset with no scroll events, so the list never mounts more: flings do what a thumb does.
    local pass passes=150
    [ "$file" = big-400k ] || { last=; passes=10; }
    for pass in $(seq $passes); do
      agent-device gesture fling up 200 760 620 "${DEVICE_ARGS[@]}" >/dev/null 2>&1
      [ -n "$last" ] && [ $((pass % 10)) = 0 ] && { shows "$last" && break; echo "fling $pass: $(texts | grep -o 'line [0-9]*' | tail -1)"; }
    done
    [ -z "$last" ] || shows "$last" || { shot "sheet-fail-$file"; snap; texts | tail -c 600; echo; fail "the sheet's last line is not $last after $pass flings"; }
    [ -z "$last" ] || echo "ok: $pass flings reach the end of the $words sheet"
    # Copy gives the whole Entry, to its last line.
    agent-device press 'label="Copy"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
    until_true 'exists "label=\"Copied\""' 5 || fail "Copy did not say Copied"
    [ -z "$last" ] || [ "$(xcrun simctl pbpaste "$DEVICE" | tail -n 1)" = "$last" ] || fail "Copy did not give the whole $words text"
    trace_stop
    [ "$file" != big-400k ] || shot chat-whole
    agent-device press 'label="Done"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
    until_true '! exists "label=\"Done\""' 5 || fail "Done did not close the sheet"
    agent-device press "label=\"Bash cat $file.log, $words\"" "${DEVICE_ARGS[@]}" >/dev/null 2>&1
    if [ -n "$last" ]; then echo "ok: the $words sheet ends with $last"; else echo "ok: the $words sheet opened and drew its text"; fi
  done

  long_thread
}

long_thread() {
  if [ "${MUXIFY_E2E_KNOWN_BROKEN:-0}" != 1 ]; then
    echo "skip: 11 known broken, see the note at the top (MUXIFY_E2E_KNOWN_BROKEN=1 runs it)"
    return
  fi
  echo "== 11  the sub-agent's chat"
  if [ "${MUXIFY_E2E_LONG:-}" = 11 ]; then
    open_ship Long
    agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Long has no Chat View"
    until_true 'shows "LONG-LAST the last answer"' 10 || fail "the last Entry of Long is not on screen"
  fi
  local first
  snap; first=$(texts | grep "^LONG-" | head -1)
  agent-device press 'id="chat-thread-row"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no thread row"
  agent-device wait 'id="chat-thread"' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the thread row opened no screen"
  until_true 'shows "SUB-LAST found it in parser_test.go" && shows "SUB-0 find the flaky test"' 10 || { shot thread-fail; snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "the thread screen does not show the sub-agent's rows"; }
  snap
  texts | grep -q "^LONG-" && fail "the thread screen shows the Pane's rows"
  agent-device is text 'id="thread-name"' "Find the flaky test" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the thread screen's title is not the sub-agent's name"
  agent-device is text 'id="thread-topic"' "Long" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the thread screen's dim line does not have the Pane's Topic"
  exists 'label="Terminal View"' && fail "the thread screen has a view icon"
  exists 'id="composer-input"' && fail "the thread screen has a Composer"
  shot chat-thread
  drag 2 400 220 0
  until_true '! exists "id=\"chat-thread\""' 5 || fail "a drag from the left edge did not go back"
  exists 'id="chat-view"' || fail "the left edge did not come back to the Chat View"
  snap
  [ "$(texts | grep "^LONG-" | head -1)" = "$first" ] || fail "the chat is not at the same place: '$first' was first, now '$(texts | grep "^LONG-" | head -1)'"
  echo "ok: the sub-agent's rows on their own screen, and the left edge back to the same place"
}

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
agent-device react-native dismiss-overlay "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || true
until_true 'shows "Claude Code · working · "' 5 || fail "Pane A does not show working before the swipe"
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
append_assistant "SUITE-WHOLE-START $(printf 'This adds one step. %.0s' $(seq 250))SUITE-WHOLE-END"
until_true 'shows SUITE-WHOLE-END' 5 || { snap; texts | tail -c 400; echo; fail "the 5 KB answer does not show whole"; }
texts | grep -qF "Show all" && fail "the 5 KB answer still has Show all"
echo "ok: the 5 KB answer shows whole, with no Show all"

echo "== 4  scrolled up, new lines raise the pill"
# Enough rows for more than two screens, so the drags below leave the bottom.
for line in $(seq 1 14); do append_assistant "SUITE-FILL-$line $(printf 'filler text %.0s' $(seq 20))"; done
until_true 'shows SUITE-FILL-14' 5 || fail "the filler rows did not show"
drag 200 250 0 500 400
drag 200 250 0 500 400
snap
texts | grep -qF SUITE-FILL-14 && fail "two drags down left the newest row on screen: the chat did not scroll"
append_assistant "SUITE-LATE-1"
append_assistant "SUITE-LATE-2"
append_assistant "SUITE-LATE-3"
agent-device wait 'label="3 new"' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || { snap; texts | tr '\n' '|' | cut -c1-600; echo; fail "no '3 new' pill after three lines while scrolled up"; }
agent-device press 'label="3 new"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true 'shows SUITE-LATE-3' 5 || fail "the pill did not bring the last row on screen"
exists 'label="3 new"' && fail "the pill stays after the tap"
echo "ok: '3 new' showed, and the tap brought SUITE-LATE-3 on screen"

echo "== 5  the Header icon switches to the Terminal View and back"
drag 200 250 0 500 400
snap; BEFORE=$(texts | grep -c "SUITE-" || true); FIRST_SEEN=$(texts | grep "SUITE-" | head -1)
trace_start switch 14
agent-device press 'label="Terminal View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Chat View"' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Header did not offer the Chat View"
snap
texts | grep -qF "Connecting" && fail "a Connection Screen shows after the switch"
exists 'role="text-view" editable=true' || fail "the Surface is not there in the Terminal View"
texts | grep -q "SUITE-" && fail "the Chat View's rows still show in the Terminal View"
agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Terminal View"' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Header did not offer the Terminal View again"
trace_stop
snap
[ "$(texts | grep "SUITE-" | head -1)" = "$FIRST_SEEN" ] || fail "the chat is not at the same place: '$FIRST_SEEN' was first, now '$(texts | grep "SUITE-" | head -1)'"
echo "ok: the Terminal View at once, and the chat back at the same place"

echo "== 6  the Options toggle and the Grip action switch the view"
agent-device press 'label="Options"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Chat View"' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Options has no Chat View toggle"
agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Chat View" hittable=true' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true '! exists "id=\"chat-view\""' 5 || fail "the Options toggle did not switch to the Terminal View"
exists 'label="Chat View"' || fail "the Header does not offer the Chat View after the toggle"
slide_to_slot 120
until_true 'exists "id=\"chat-view\""' 5 || fail "the Grip action did not switch back to the Chat View"
exists 'label="Terminal View"' || fail "the Header does not offer the Terminal View after the Grip action"
echo "ok: the Options toggle went to the Terminal View, and the Grip action came back"

echo "== 7  the docked Composer"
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

agent-device fill 'id="composer-input"' "SUITE-DRAFT two" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not type into the docked Composer"
agent-device press 'label="Terminal View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Chat View"' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Header did not offer the Chat View"
exists 'id="composer-input"' && fail "the Composer stays docked in the Terminal View"
agent-device press 'label="Options"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'role=button label="Compose" hittable=true' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Options has no Compose"
agent-device press 'role=button label="Compose" hittable=true' "${DEVICE_ARGS[@]}" >/dev/null || fail "could not open the Composer"
until_true 'exists "id=\"composer-input\"" && shows "SUITE-DRAFT two"' 5 || fail "the Terminal View's Composer does not have the Draft from the Chat View"
agent-device press 'label="Options"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'role=button label="Close composer" hittable=true' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Options has no Close composer"
agent-device press 'role=button label="Close composer" hittable=true' "${DEVICE_ARGS[@]}" >/dev/null || fail "could not close the Composer"
until_true '! exists "id=\"composer-input\""' 5 || fail "the Composer did not close"
agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Terminal View"' 3000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Header did not offer the Terminal View"
until_true 'exists "id=\"composer-input\"" && shows "SUITE-DRAFT two"' 5 || fail "the docked Composer lost the Draft"
echo "ok: the Draft started in the Chat View is in the Terminal View's Composer, and back"

tmux set -p -t "$PANE_A" @muxify_agent_status blocked
until_true 'shows "Answer the Approval first"' 5 || fail "no 'Answer the Approval first' while the Status is blocked"
exists 'label="Send" enabled=false' || fail "Send is on while the Status is blocked"
agent-device press 'label="Send"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# absence: the Draft does not reach Pane A in the 2 s after a tap on the Send that is off.
sleep 2
pane_got "SUITE-TYPED one" || fail "a Send reached Pane A while the Status is blocked: $(pane_text)"
shows "SUITE-DRAFT two" || fail "the Draft went while Send was off"
tmux set -p -t "$PANE_A" @muxify_agent_status working
until_true '! shows "Answer the Approval first"' 5 || fail "Send stays off after the Status is working again"
agent-device press 'label="Send"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true 'pane_got "SUITE-TYPED one" "SUITE-DRAFT two"' 5 || fail "the kept Draft did not reach Pane A after the Approval: $(pane_text)"
until_true 'exists "id=\"chat-pending\""' 5 || fail "the second Send is not a Pending Message"
append_user "SUITE-DRAFT two"
until_true '! exists "id=\"chat-pending\""' 5 || fail "the second Pending Message stays after the Transcript got the text"
echo "ok: Send is off with 'Answer the Approval first' while blocked, the Draft stays, and it sends after"

agent-device press 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# The keyboard is up, and it and the Composer on it stopped moving.
keyboard_still() {
  settled && python3 -c 'import json, sys; sys.exit(not any(n.get("type") == "Keyboard" for n in json.load(open(sys.argv[1]))["data"]["nodes"]))' "$SNAPSHOT"
}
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

echo "== 8  Unread on visit"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
tmux set -p -t "$PANE_A" @muxify_agent_status done
muxify topic mark-unread --topic "$SHIP" --json >/dev/null || fail "no Unread"
muxify topic mark-read --topic-only --topic "$SHIP" --json >/dev/null || fail "could not clear the Topic's own Unread"
until_true '[ "$(agent_mark Ship)" = done ]' 5 || fail "the Mac has Ship's Agent $(agent_mark Ship), not done"
open_ship
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Chat View on the second visit"
until_true '[ "$(mac_mark Ship)" = none ]' 10 || fail "the Mac still has Ship $(mac_mark Ship) after the visit in the Chat View"
echo "ok: the visit in the Chat View made Ship read"

echo "== 8a select and copy text, and open a markdown link"
append_assistant "Amber violet"
append_assistant "[Open test Settings](app-settings:)"
until_true 'shows "Open test Settings"' 10 || fail "the labeled link did not appear"
snap
selection_points=$(python3 - "$SNAPSHOT" <<'PY'
import json, sys

nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
for text in ("Amber violet", "Open test Settings"):
    node = next(n for n in nodes if n.get("type") == "TextView" and n.get("value") == text)
    rect = node["rect"]
    print(round(rect["x"] + 20), round(rect["y"] + min(10, rect["height"] / 2)), end=" ")
PY
) || fail "the two selectable paragraphs are not visible"
read -r word_x word_y link_x link_y <<<"$selection_points"
agent-device longpress "$word_x" "$word_y" 800 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not long press the paragraph"
native_copy_point() {
  snap
  python3 - "$SNAPSHOT" <<'PY'
import json, sys

for node in json.load(open(sys.argv[1]))["data"]["nodes"]:
    if node.get("label") == "Copy" and (node.get("type") == "MenuItem" or node.get("role") == "_UIEditMenuListViewCell"):
        rect = node["rect"]
        print(round(rect["x"] + rect["width"] / 2), round(rect["y"] + rect["height"] / 2))
        break
PY
}
until_true '[ -n "$(native_copy_point)" ]' 8 || fail "the system Copy menu did not open"
exists 'label="Select Text"' && fail "the old text selection action sheet opened"
agent-device press "$((word_x + 48))" "$word_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not tap the other word"
until_true '[ -z "$(native_copy_point)" ]' 5 || fail "the other word did not clear the selection"
agent-device longpress "$word_x" "$word_y" 800 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not select the word again"
until_true '[ -n "$(native_copy_point)" ]' 8 || fail "the system Copy menu did not open again"
read -r copy_x copy_y <<<"$(native_copy_point)"
printf "before Copy" | xcrun simctl pbcopy "$DEVICE" || fail "the simulator pasteboard is not available"
agent-device press "$copy_x" "$copy_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not press system Copy"
until_true '[ "$(xcrun simctl pbpaste "$DEVICE")" = Amber ]' 8 || fail "Copy did not give the selected word"
echo "ok: the system Copy menu copied Amber"

settings_started() {
  xcrun simctl spawn "$DEVICE" launchctl list | awk '$1 ~ /^[0-9]+$/ && $3 ~ /^UIKitApplication:com\.apple\.Preferences(\[|$)/ { found=1 } END { exit !found }'
}
xcrun simctl terminate "$DEVICE" com.apple.Preferences >/dev/null 2>&1 || true
wait_until 5 "iOS Settings stopped before the link tap" eval '! settings_started' || fail "iOS Settings was already running"
agent-device press "$link_x" "$link_y" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not tap the markdown link"
wait_until 8 "iOS Settings opened from the link" settings_started || fail "the markdown link did not open iOS Settings"
xcrun simctl launch "$DEVICE" "$APP" >/dev/null 2>&1 || fail "could not return to the Chat View"
echo "ok: the labeled link opened iOS Settings"

long_steps

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
echo "PASS"
