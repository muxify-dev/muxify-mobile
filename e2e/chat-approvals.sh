#!/bin/bash
# e2e: seam:approvals
# e2e proves: `src/components/approval-bar.tsx` `src/components/approval-card.tsx` `src/components/answer-text-sheet.tsx` `src/chat/answer.ts` `src/chat/question-picks.ts` `e2e/lib/approval-payload.py` `e2e/lib/codex-approvals.sh` `e2e/lib/host-cli-answer.sh` `e2e/chat-approvals/*` `modules/chat-list/*` `src/components/chat-list.tsx`
#
# Claude Code Approvals as cards in the phone's Chat View, against a sandboxed
# Muxify on this Mac, the dev Host (see e2e/sandbox.sh). It needs a Host CLI
# with the `approvals` capability (desktop 06, 07 and 08), and that desktop
# worktree's Claude Code hook:
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     scripts/ios-sim run iphone -- bash e2e/chat-approvals.sh
#
# With the argument `codex` it runs the Codex steps of e2e/lib/codex-approvals.sh
# instead, which say what they need.
#
# The hook is <desktop worktree>/extensions/claude/muxify-approval.sh, or
# MUXIFY_E2E_HOOK. No Claude Code runs: the suite runs the hook as Claude Code
# does, in the background, with TMUX_PANE of Pane A and a `PermissionRequest`
# payload of Pane A's conversation on stdin (e2e/lib/approval-payload.py), and
# reads the decision it prints. Topic Ship is the one of e2e/chat-view.sh.
# The cards are in the Bottom Slot of the Chat View's native list (ADR 0072).
#
#   1  Tool: the card shows within 2 s with its options; "Allow once" makes
#      the hook print the allow decision and exit 0, and the card goes within 2 s
#   2  Questions: two questions take a pick, picks and one "Other…" text, and
#      "Send answers" prints them in Claude Code's form
#   3  Plan: "Change the plan…" prints deny with the text; a long plan stays in
#      a box of at most 40% of the screen, and flings in the box scroll it to
#      its last step while the chat list stays in place; "Approve in Terminal"
#      ends the hook with no decision and shows the Terminal View
#   4  Terminal first: the tool's result in the Transcript closes the card within
#      2 s, and the hook ends with no decision
#   5  Not watched: in the Terminal View, the hook ends at once with no decision
#   6  Perf: ten runs of hook start to card, and of tap to decision
#
# Jest proves the rest of the card (src/components/approval-card.test.tsx):
# "Other…" of a question that takes one answer sends its typed text in `other`
# (line 351), and a tap on a label of such a question answers it (line 331);
# "Deny…" opens the Answer sheet and Send sends its text, "Always allow…"
# answers only on a second tap within 4 s, and a tap on a label answers a
# question that takes one answer. It also proves that the Log names the
# Approval and its option, and never its title, body or typed text. Jest proves
# what the Composer says while the Status is blocked and no card comes
# (src/chat/send-off.test.ts, src/hooks/use-send-off.test.tsx).
#
# Every check of the card is a snapshot of the screen, polled with wait_until
# (e2e/wait.sh): the same poll as the baseline's.
#
# MUXIFY_E2E_BASELINE=1 runs the baseline instead, on an app from before the
# Chat View: ten times, the time from `@muxify_agent_status blocked` to the
# blocked mark on Ship's card in the Title Sheet, over the same link and Host
# Server.
#
# MUXIFY_E2E_SHOTS=<folder> saves approval-question.png (descriptions and
# "Other…"), approval-plan-long.png and approval-plan-long-end.png (the long
# plan scrolled to its last step).
#
# MUXIFY_E2E_TRACE=<folder> records the mount of the long plan's card and
# three tool card mounts with Instruments (Time Profiler and Hangs), as
# plan-long.trace and card-<n>.trace, and prints e2e/lib/trace-summary.py's
# line for each.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/wait.sh"
. "$HERE/lib/keyboard.sh"
. "$HERE/lib/xcui.sh"
. "$HERE/lib/host-cli-answer.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
BASELINE=${MUXIFY_E2E_BASELINE:-0}
HOOK=${MUXIFY_E2E_HOOK:-$(cd "$(dirname "${MUXIFY_E2E_MUXIFY:-/}")/../.." 2>/dev/null && pwd)/extensions/claude/muxify-approval.sh}
HOOKS="$MUXIFY_E2E_ROOT/hooks"
ALLOW='{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'
export CONVERSATION_ID

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac
[ "$BASELINE" = 1 ] || [ "${1:-}" = codex ] || [ -f "$HOOK" ] || { echo "no Claude Code hook at $HOOK: set MUXIFY_E2E_HOOK"; exit 1; }
mkdir -p "$HOOKS"

HOOK_PIDS=()
# A hook that a failed step left waiting would hold its Approval for 600 s: end it, and the `muxify` under it.
stop_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do stop_tree "$child"; done
  kill "$1" 2>/dev/null
}
cleanup() { local pid; if [[ -n ${watcher:-} ]]; then stop_tree "$watcher"; fi; for pid in "${HOOK_PIDS[@]}"; do stop_tree "$pid"; done; agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; shot "fail-$(date +%H%M%S)"; exit 1; }

worst() { tr ' ' '\n' | sort -n | tail -1; }

shot() {
  [ -n "${MUXIFY_E2E_SHOTS:-}" ] || return 0
  mkdir -p "$MUXIFY_E2E_SHOTS"
  agent-device screenshot "$MUXIFY_E2E_SHOTS/$1.png" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || echo "no screenshot $1"
}

# Writes the whole screen's tree to $SNAPSHOT. A snapshot taken while the screen moves can fail, so it tries again.
snap_once() {
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$SNAPSHOT" 2>/dev/null \
    && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 10 "a snapshot of the screen" snap_once; }
# Where each node of the last snapshot is, one a line.
layout() {
  python3 - "$SNAPSHOT" <<'PY' 2>/dev/null
import json, sys
for n in json.load(open(sys.argv[1]))["data"]["nodes"]:
    r = n.get("rect") or {}
    print(n.get("label") or n.get("identifier") or "", *(int(r.get(k, 0)) for k in ("x", "y", "width", "height")))
PY
}
# Holds when a new snapshot has every node where the last one had it: the screen stopped moving.
settled() {
  local before
  before=$(layout)
  snap && [ "$(layout)" = "$before" ]
}
# Whether the last snapshot has a node whose identifier (a testID, or an SF Symbol's name) is $1.
has() {
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
sys.exit(0 if any(n.get("identifier") == sys.argv[2] for n in json.load(open(sys.argv[1]))["data"]["nodes"]) else 1)
PY
}
# The label, text and value of the first node whose identifier is $1, on the last snapshot.
words_of() {
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
n = next((n for n in json.load(open(sys.argv[1]))["data"]["nodes"] if n.get("identifier") == sys.argv[2]), {})
print(" ".join(str(n.get(k) or "") for k in ("label", "text", "value")))
PY
}
# The height of the first node whose identifier is $1, and the screen's, as `node screen`.
heights() {
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
node = next(n["rect"]["height"] for n in nodes if n.get("identifier") == sys.argv[2])
print(int(node), int(max(n["rect"]["y"] + n["rect"]["height"] for n in nodes if n.get("rect"))))
PY
}
# The rect of the first node whose identifier is $1, on the last snapshot, as `x y width height`.
rect_of() {
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
r = next(n["rect"] for n in json.load(open(sys.argv[1]))["data"]["nodes"] if n.get("identifier") == sys.argv[2])
print(*(int(r[k]) for k in ("x", "y", "width", "height")))
PY
}
# Whether the last snapshot shows a text that holds $1 inside the rect of the node whose identifier is $2.
shows_inside() {
  python3 - "$SNAPSHOT" "$1" "$2" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
box = next(n["rect"] for n in nodes if n.get("identifier") == sys.argv[3])
def inside(r):
    middle = r["y"] + r["height"] / 2
    return box["y"] <= middle <= box["y"] + box["height"]
words = lambda n: " ".join(str(n.get(k) or "") for k in ("label", "text", "value"))
sys.exit(0 if any(sys.argv[2] in words(n) and n.get("rect") and inside(n["rect"]) for n in nodes) else 1)
PY
}
# Snapshots until the shell test $1 holds, for up to $2 seconds. Prints the ms from $3 (now by default).
poll() {
  local from=${3:-$(now_ms)}
  wait_until "${2:-10}" "$1" snap_holds "$1" || return 1
  echo $(( $(now_ms) - from ))
}
snap_holds() { snap && eval "$1"; }
press() { agent-device press "id=\"$1\"" "${DEVICE_ARGS[@]}" >"$MUXIFY_E2E_ROOT/press.log" 2>&1 || { echo "press $1:"; cat "$MUXIFY_E2E_ROOT/press.log"; return 1; }; }
# Types into the sheet's field. The runner cannot always confirm the text in a field of a sheet, so the step that
# follows reads the field's value itself.
fill() { agent-device fill "id=\"$1\"" "$2" --delay-ms 40 "${DEVICE_ARGS[@]}" >"$MUXIFY_E2E_ROOT/fill.log" 2>&1 || grep -q TEXT_INPUT_COMMIT_NOT_OBSERVED "$MUXIFY_E2E_ROOT/fill.log" || { cat "$MUXIFY_E2E_ROOT/fill.log"; return 1; }; }

# Runs the hook as Claude Code does, in the background, with the payload $2 on stdin. $1 names its files in $HOOKS.
hook() {
  printf '%s' "$2" >"$HOOKS/$1.json"
  rm -f "$HOOKS/$1.exit"
  HOOK_START=$(now_ms)
  ( TMUX_PANE=$PANE_A sh "$HOOK" <"$HOOKS/$1.json" >"$HOOKS/$1.out" 2>"$HOOKS/$1.err"
    echo $? >"$HOOKS/$1.code"; now_ms >"$HOOKS/$1.end"; mv "$HOOKS/$1.code" "$HOOKS/$1.exit" ) &
  HOOK_PIDS+=($!)
  echo "$1 start $HOOK_START" >>"$HOOKS/times"
}
# Waits up to $2 seconds for hook $1 to end; then its end time is in $HOOKS/$1.end.
hook_ends() {
  wait_until "$2" "hook $1 to end" [ -f "$HOOKS/$1.exit" ] || return 1
  echo "$1 end $(cat "$HOOKS/$1.end") exit $(cat "$HOOKS/$1.exit")" >>"$HOOKS/times"
}
hook_out() { cat "$HOOKS/$1.out"; }
# Whether hook $1 printed the decision $2, as JSON.
decided() {
  python3 - "$HOOKS/$1.out" "$2" <<'PY'
import json, sys
sys.exit(0 if json.loads(open(sys.argv[1]).read() or "null") == json.loads(sys.argv[2]) else 1)
PY
}
# Whether question hook $1 printed allow with its questions and the answers $2.
answered() {
  python3 - "$HOOKS/$1.json" "$HOOKS/$1.out" "$2" <<'PY'
import json, sys
body, out = json.load(open(sys.argv[1])), json.loads(open(sys.argv[2]).read() or "null")
want = dict(hookSpecificOutput=dict(hookEventName="PermissionRequest", decision=dict(
    behavior="allow", updatedInput=dict(body["tool_input"], answers=json.loads(sys.argv[3])))))
sys.exit(0 if out == want else 1)
PY
}
payload() { python3 -I "$HERE/lib/approval-payload.py" "$1" "$TRANSCRIPT" "$MUXIFY_E2E_ROOT/Ship" "${@:2}"; }
watched() { ls "$MUXIFY_E2E_ROOT/run/watching" 2>/dev/null | grep -q "^$CONVERSATION_ID\."; }
# Waits up to $2 seconds (10 by default) for the shell test $1 to hold.
until_true() { wait_until "${2:-10}" "$1" eval "$1"; }

TRACE_PID=
trace_start() {
  [ -n "${MUXIFY_E2E_TRACE:-}" ] || return 0
  mkdir -p "$MUXIFY_E2E_TRACE"
  rm -rf "$MUXIFY_E2E_TRACE/$1.trace"
  TRACE_NAME=$1
  local pid
  pid=$(xcrun simctl spawn "$DEVICE" launchctl list | awk -v app="UIKitApplication:$APP" 'index($3, app) == 1 && $1 != "-" { print $1; exit }')
  xcrun xctrace record --template 'Time Profiler' --instrument Hangs --device "$DEVICE" --attach "$pid" \
    --time-limit "${2:-10}s" --output "$MUXIFY_E2E_TRACE/$1.trace" >"$MUXIFY_E2E_TRACE/$1.log" 2>&1 &
  TRACE_PID=$!
  wait_until 15 "xctrace to start recording $1" recording || echo "note: xctrace did not start recording $1"
}
# Whether xctrace records: its bundle gets a run when the recording starts. An xctrace that ended records nothing more.
recording() {
  compgen -G "$MUXIFY_E2E_TRACE/$TRACE_NAME.trace/*.run" >/dev/null || ! kill -0 "$TRACE_PID" 2>/dev/null
}
trace_stop() {
  [ -n "$TRACE_PID" ] || return 0
  wait "$TRACE_PID" 2>/dev/null
  TRACE_PID=
  echo "trace $TRACE_NAME: $(python3 -I "$HERE/lib/trace-summary.py" "$MUXIFY_E2E_TRACE/$TRACE_NAME.trace")"
}

# The app's Settings for this run: the Chat View on (it is off by default), the Board tab, and the Title Sheet's Topics list for the baseline.
python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, os, sys
path = sys.argv[1]
settings = json.load(open(path))
records = json.load(open(path.replace("muxify-settings.json", "muxify-records.json")))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
settings["chooserListPreferences"] = {host["id"]: ["sessions", "windows", "topics"] for host in records["hosts"]}
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY

[ "${1:-}" = codex ] && . "$HERE/lib/codex-approvals.sh"

seed_ship || fail "could not seed Ship"

agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Dev Host"
agent-device wait 'label="Topic Ship"' 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Topic Ship on Home"
agent-device press 'role=button label="Topic Ship"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1


if [ "$BASELINE" = 1 ]; then
  echo "== baseline: Status blocked to the mark on Ship's card in the Title Sheet"
  agent-device wait 'id="header-title"' 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "Ship did not open"
  wait_until 10 "Ship's screen to stop moving" settled || fail "Ship's screen did not stop moving"
  press header-title
  agent-device wait 'label="Close Choose"' 8000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Title Sheet did not open"
  agent-device press 'label="Topics"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  agent-device wait 'label="Topic Ship"' 8000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Title Sheet lists no Topic Ship"
  # The mark that Ship's card shows, by its symbol: blocked, another, or none.
  ship_mark() {
    python3 - "$SNAPSHOT" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
card = next((n["rect"] for n in nodes if n.get("label") == "Topic Ship"), None)
inside = lambda r: card and card["y"] <= r["y"] + r["height"] / 2 <= card["y"] + card["height"]
print("blocked" if any(n.get("identifier") == "hand.raised.fill" and inside(n["rect"]) for n in nodes) else "other")
PY
  }
  times=
  for run in $(seq 10); do
    tmux set -p -t "$PANE_A" @muxify_agent_status working
    poll '[ "$(ship_mark)" = other ]' 10 >/dev/null || fail "run $run: Ship's card kept the blocked mark"
    from=$(now_ms)
    tmux set -p -t "$PANE_A" @muxify_agent_status blocked
    ms=$(poll '[ "$(ship_mark)" = blocked ]' 10 "$from") || fail "run $run: no blocked mark on Ship's card"
    times="$times $ms"
  done
  echo "baseline ms:$times; worst $(echo $times | worst)"
  echo "PASS: baseline"
  exit 0
fi

# Step 3 taps Approve in Terminal through XCUITest (e2e/chat-approvals/ChatApprovalsTests.swift), so its runner is
# built before the steps.
: "${MUXIFY_E2E_DEVICE:=${SIMULATOR_UDID:?Run this through scripts/ios-sim run iphone, or set MUXIFY_E2E_DEVICE}}"
xcui_build "$HERE/chat-approvals/ChatApprovalsTests.swift" chat-approvals "$MUXIFY_E2E_ROOT/xcui" \
  || fail "the XCUITest runner did not build"

agent-device wait 'id="chat-view"' 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "Ship did not open in the Chat View"
host_cli_settled
until_true watched 10 || fail "the Chat View holds no presence file of the conversation"

card_up() { has approval-card; }
card_gone() { ! has approval-card; }

echo "== 1  Tool: the card, and Allow once"
CMD="touch $MUXIFY_E2E_ROOT/x-tool"
# The Host releases an Approval when its last watcher leaves. Keep it open for the returning phone.
python_bin=$(python3 -c 'import sys; print(sys.executable)')
HOME=$SANDBOX_HOME "$python_bin" -I "$HERE/lib/watcher.py" watch "$PANE_A" "$HOOKS/watcher.jsonl" &
watcher=$!
two_clients() { [ "$(ls "$MUXIFY_E2E_ROOT/run/watching" | grep -c "^$CONVERSATION_ID\.")" -ge 2 ]; }
wait_until 10 "the phone and a second client to watch Ship" two_clients || fail "no second watcher"
hook tool "$(payload tool "$CMD")"
tool_card_ready() {
  python3 - "$SNAPSHOT" <<'OPTIONS'
import json, sys
ids = {node.get("identifier") for node in json.load(open(sys.argv[1]))["data"]["nodes"]}
options = {"approval-option-" + option for option in ("allow", "always", "deny", "terminal")}
sys.exit(0 if "approval-card" in ids and options <= ids else 1)
OPTIONS
}
ms=$(poll tool_card_ready 2 "$HOOK_START") || fail "no card with all four options within 2 s of the hook's start"
words_of approval-title | grep -qF "Allow Bash: $CMD" || fail "the title is '$(words_of approval-title)'"
for option in allow always deny terminal; do has "approval-option-$option" || fail "the card has no option $option"; done
texts=$(python3 -c 'import json,sys; print("\n".join(str(n.get("label") or "") for n in json.load(open(sys.argv[1]))["data"]["nodes"]))' "$SNAPSHOT")
grep -qF "You can also answer in the terminal" <<<"$texts" || echo "note: the card does not say the terminal also answers"
grep -qF "Answer the Approval first" <<<"$texts" || fail "Send is on while the card is open"
. "$HERE/lib/needs-link.sh"
needs_link 'id="approval-option-allow"' approval-title
[ ! -f "$HOOKS/tool.exit" ] || fail "an offline tap answered the Approval"
press approval-option-allow
hook_ends tool 5 || fail "the hook did not end after Allow once"
[ "$(hook_out tool)" = "$ALLOW" ] || fail "the hook printed '$(hook_out tool)'"
[ "$(cat "$HOOKS/tool.exit")" = 0 ] || fail "the hook exited $(cat "$HOOKS/tool.exit")"
poll card_gone 2 >/dev/null || fail "the card stayed 2 s after its answer"
kill "$watcher" 2>/dev/null
wait "$watcher" 2>/dev/null || true
unset watcher
echo "ok: card in $ms ms, allow printed, card gone"

echo "== 2  Questions"
hook questions "$(payload question '[["Which colour?", ["Red", "Green", "Blue"], false], ["Which fruits?", ["Apple", "Plum", "Fig"], true]]')"
poll 'has approval-other-1' 5 >/dev/null || fail "the questions did not show with Other…"
shot approval-question
press approval-pick-0-1
press approval-pick-1-0
press approval-pick-1-1
press approval-other-1
poll 'has approval-text' 5 >/dev/null || fail "Other… opened no text sheet"
fill approval-text "Kiwi, gold" || fail "could not type the answer"
poll '[[ "$(words_of approval-text)" == *Kiwi* ]]' 5 >/dev/null || fail "the sheet does not hold the answer"
poll keyboard_still 10 >/dev/null || fail "the keyboard did not come back after the typing"
press approval-text-send
poll '! has approval-text' 5 >/dev/null || fail "the sheet stayed after Done"
[ -f "$HOOKS/questions.exit" ] && fail "the answers went before Send answers"
press approval-send-answers
hook_ends questions 5 || fail "the hook did not end after Send answers"
answered questions '{"Which colour?": "Green", "Which fruits?": "Apple, Plum, \"Kiwi, gold\""}' \
  || fail "the hook printed '$(hook_out questions)'"
echo "ok: picks and an Other… text answered two questions"

echo "== 3  Plans"
printf '# Plan\n\n1. Make the file **x**\n2. Check it with `ls`\n' >"$MUXIFY_E2E_ROOT/plan.md"
hook plan "$(payload plan "$MUXIFY_E2E_ROOT/plan.md")"
poll 'has approval-option-change' 5 >/dev/null || fail "the plan did not show as a card"
has approval-option-terminal || fail "the plan card has no Approve in Terminal"
has approval-option-allow && fail "the plan card offers an allow"
press approval-option-change
poll 'has approval-text' 5 >/dev/null || fail "Change the plan… opened no text sheet"
# By now the chat shows read-only text fields, which XCUI lists as TextViews too, and `fill` can pick one of those
# (TEXT_ENTRY_MISMATCH). A tap on the sheet's field, then `type` into the focused field, reaches the right one.
press approval-text || fail "could not tap the field of the change"
agent-device type "add tests" --delay-ms 40 "${DEVICE_ARGS[@]}" >"$MUXIFY_E2E_ROOT/type.log" 2>&1 \
  || { cat "$MUXIFY_E2E_ROOT/type.log"; fail "could not type the change"; }
poll '[[ "$(words_of approval-text)" == *"add tests"* ]]' 5 >/dev/null || fail "the sheet does not hold the change"
poll keyboard_still 10 >/dev/null || fail "the keyboard did not come back after the typing"
press approval-text-send
hook_ends plan 5 || fail "the hook did not end after Send"
decided plan '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"add tests"}}}' \
  || fail "the hook printed '$(hook_out plan)'"
# The plan is longer than LONG_PLAN in src/components/approval-card.tsx (4096), so the card cuts it into pieces and
# mounts the pieces in sight: 399 steps are 5 pieces, and 2 or 3 flings reach the last. A trace measures the
# mount of a much longer plan.
last_step=399
[ -z "${MUXIFY_E2E_TRACE:-}" ] || last_step=1999
python3 -c 'import sys; print("# A long plan\n\n" + "".join("- Step %04d: change the parser and test it.\n" % n for n in range(1, int(sys.argv[1]) + 1)))' "$last_step" >"$MUXIFY_E2E_ROOT/long-plan.md"
[ "$(wc -c <"$MUXIFY_E2E_ROOT/long-plan.md")" -gt $(( 4096 * 4 )) ] || fail "the long plan is not longer than four pieces"
trace_start plan-long 8
hook long "$(payload plan "$MUXIFY_E2E_ROOT/long-plan.md")"
poll 'has approval-plan-box' 5 >/dev/null || fail "the long plan did not show as a card"
trace_stop
read -r box screen <<<"$(heights approval-plan-box)"
[ $(( box * 10 )) -le $(( screen * 4 + 10 )) ] || fail "the plan box is $box pt of a $screen pt screen"
has chat-status || fail "the long plan pushed the Status row off the screen"
shot approval-plan-long
# Flings inside the box move the plan, not the chat: the card's title keeps its place while the last step comes into the box.
read -r bx by bw bh <<<"$(rect_of approval-plan-box)"
title_y=$(rect_of approval-title | cut -d' ' -f2)
flings=0
until shows_inside "Step $(printf %04d "$last_step"):" approval-plan-box; do
  [ "$flings" -lt 40 ] || fail "40 flings in the plan box did not show its last step"
  # Two flings for each snapshot: a snapshot costs about as much as a fling. A pan of 40 ms is fast enough to leave
  # momentum: about 190 steps a fling.
  for _ in 1 2; do
    agent-device gesture pan $(( bx + bw / 2 )) $(( by + bh * 9 / 10 )) 0 -$(( bh * 8 / 10 )) 40 "${DEVICE_ARGS[@]}" >"$MUXIFY_E2E_ROOT/fling.log" 2>&1 \
      || { cat "$MUXIFY_E2E_ROOT/fling.log"; fail "could not fling in the plan box"; }
    flings=$(( flings + 1 ))
  done
  snap || fail "no snapshot after a fling"
  [ "$(rect_of approval-title | cut -d' ' -f2)" = "$title_y" ] || fail "a fling in the plan box moved the chat list"
done
has chat-status || fail "the flings pushed the Status row off the screen"
shot approval-plan-long-end
echo "ok: $flings flings in the box showed the plan's last step, and the chat list stayed in place"
# Not `press`: agent-device probes each of the chat's text views before a tap, and with this plan up that runs out of
# time. XCUITest finds the button in one query.
xcui_test -only-testing AgentDeviceRunnerUITests/ChatApprovalsTests/testApproveInTerminal \
  || { xcui_failures; fail "XCUITest could not tap Approve in Terminal"; }
echo "ok: XCUITest tapped Approve in Terminal: $(grep -o "passed ([0-9.]* seconds)" "$XCUI_LOGS/test.log")"
hook_ends long 5 || fail "the hook did not end after Approve in Terminal"
[ -z "$(hook_out long)" ] || fail "Approve in Terminal made the decision '$(hook_out long)'"
poll '! has chat-view' 3 >/dev/null || fail "Approve in Terminal did not show the Terminal View"
echo "ok: the change printed deny; the plan box is $box of $screen pt; Approve in Terminal gave the Terminal View"
agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
poll 'has chat-view' 5 >/dev/null || fail "the Chat View did not come back"
until_true watched 10 || fail "the Chat View holds no presence file again"

echo "== 4  Terminal first"
CALL=toolu_suite$(date +%s)
CMD="touch $MUXIFY_E2E_ROOT/x-first"
record() {
  python3 - "$TRANSCRIPT" "$CONVERSATION_ID" "$CALL" "$CMD" "$1" <<'PY'
import datetime, json, sys, uuid
path, session, call, command, which = sys.argv[1:6]
stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
base = dict(isSidechain=False, userType="external", cwd="/work", sessionId=session, version="2.1.296",
            uuid=str(uuid.uuid4()), timestamp=stamp)
if which == "use":
    line = dict(base, type="assistant", message=dict(role="assistant", type="message", id="msg_" + uuid.uuid4().hex,
                content=[dict(type="tool_use", id=call, name="Bash", input=dict(command=command, description="Make a file for the check"))]))
else:
    line = dict(base, type="user", message=dict(role="user", content=[dict(type="tool_result", tool_use_id=call, content="", is_error=False)]))
open(path, "a").write(json.dumps(line) + "\n")
PY
}
record use
hook first "$(payload tool "$CMD")"
poll card_up 5 >/dev/null || fail "no card"
from=$(now_ms)
record result
ms=$(poll card_gone 2 "$from") || fail "the card stayed 2 s after the terminal answered"
hook_ends first 5 || fail "the hook did not end after the terminal answered"
[ -z "$(hook_out first)" ] || fail "the hook decided after the terminal answered: '$(hook_out first)'"
echo "ok: the card went $ms ms after the result, and the hook decided nothing"

echo "== 5  Not watched"
agent-device press 'label="Terminal View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
poll '! has chat-view' 5 >/dev/null || fail "the Header did not show the Terminal View"
until_true '! watched' 10 || fail "the Terminal View kept the presence file"
hook unwatched "$(payload tool "touch $MUXIFY_E2E_ROOT/x-unwatched")"
hook_ends unwatched 5 || fail "the hook waited with no Chat View"
elapsed=$(( $(cat "$HOOKS/unwatched.end") - HOOK_START ))
[ -z "$(hook_out unwatched)" ] || fail "the hook decided with no Chat View"
[ "$elapsed" -lt 1000 ] || fail "the hook took $elapsed ms with no Chat View"
echo "ok: the hook ended in $elapsed ms with no decision"
agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
poll 'has chat-view' 5 >/dev/null || fail "the Chat View did not come back"
until_true watched 10 || fail "the Chat View holds no presence file again"

echo "== 6  Perf: hook start to card, and tap to decision"
# One snapshot's cost, the poll's step: the card times are at most this much late.
a=$(now_ms); snap; b=$(now_ms); echo "a snapshot takes $(( b - a )) ms"
cards= taps=
for run in $(seq 10); do
  hook "perf-$run" "$(payload tool "touch $MUXIFY_E2E_ROOT/x-perf-$run")"
  ms=$(poll card_up 5 "$HOOK_START") || fail "run $run: no card"
  cards="$cards $ms"
  from=$(now_ms)
  press approval-option-allow
  hook_ends "perf-$run" 5 || fail "run $run: the hook did not end"
  [ "$(hook_out "perf-$run")" = "$ALLOW" ] || fail "run $run: the hook printed '$(hook_out "perf-$run")'"
  taps="$taps $(( $(cat "$HOOKS/perf-$run.end") - from ))"
  poll card_gone 3 >/dev/null || fail "run $run: the card stayed"
done
echo "hook start to card ms:$cards; worst $(echo $cards | worst)"
echo "tap to decision ms:$taps; worst $(echo $taps | worst)"

if [ -n "${MUXIFY_E2E_TRACE:-}" ]; then
  for run in 1 2 3; do
    trace_start "card-$run" 8
    hook "trace-$run" "$(payload tool "touch $MUXIFY_E2E_ROOT/x-trace-$run")"
    poll card_up 5 >/dev/null || fail "trace $run: no card"
    trace_stop
    press approval-option-allow
    hook_ends "trace-$run" 5 || fail "trace $run: the hook did not end"
    poll card_gone 3 >/dev/null || fail "trace $run: the card stayed"
  done
fi

echo
echo "PASS: tool, questions, plans, terminal first and not watched answered the hook from the phone"
