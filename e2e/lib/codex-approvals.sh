#!/bin/bash
#
# The Codex steps of e2e/chat-approvals.sh, which sources this file for
#
#   MUXIFY_E2E_MUXIFY=<desktop build> scripts/ios-sim run iphone -- bash e2e/chat-approvals.sh codex
#
# It needs a Host CLI with desktop 09 (`muxify agent approval --agent codex`):
# the Debug app's CLI of a desktop worktree, <desktop>/build/Build/Products/
# Debug/Muxify.app/Contents/Resources/bin/muxify. The hooks are that worktree's
# extensions/codex/muxify-approval.sh and muxify-status.sh, or
# MUXIFY_E2E_CODEX_HOOKS, a folder that has both. The fixtures are the
# worktree's MuxifyCore fixtures, or MUXIFY_E2E_FIXTURES.
#
# No Codex runs. Topic Kite's Pane runs a fake `codex` with a copy of a Codex
# 0.170.0 rollout. The suite appends the records Codex writes, runs the status
# hook as Codex does, and runs the approval hook in the background with a
# `PermissionRequest` payload in the shape of the real one (desktop 09's
# probe), with the TMUX_PANE of another Pane, as the Codex daemon does. Every
# hook runs with the HOME of the sandbox's sshd.
#
#   C1  Tool: the card shows within 2 s with "Allow", "Deny…" and "Answer in
#       Terminal", and "The terminal waits for this answer"; "Allow" makes the
#       hook print allow
#   C2  Deny: "Deny…" and a text make the hook print deny with the text
#   C3  Question: a request_user_input_async call shows a read-only card with
#       only "Answer in Terminal"; the status hook does not wait, and no
#       Approval hook waits; "Answer in Terminal" shows the Terminal View with no
#       bar, and the card that stays says the terminal has it
#   C4  Interrupt: the hook killed as Esc kills it, and turn_aborted in the
#       rollout: the card goes within 2 s, the chat shows "aborted", and Send
#       is on again
#   C5  Bar: another client watches, and the phone shows the Terminal View.
#       Ten runs: the bar shows within 2 s and leaves the Pane's size as it
#       was; "Answer here" makes the hook exit with no decision within 1 s,
#       the other client gets approval_closed by terminal, and the bar goes
#   C6  Switch: no other client. Ten runs: a tap on the Header's Terminal View
#       icon makes the hook exit with no decision within 1 s
#   C7  Log: the answers' lines, and no title, body or typed text
#
# Perf: the ping round trip of a `muxify server` on the same Host is the
# baseline. A tap to the hook's exit fails over 1 s, or over the worst ping
# plus 500 ms. The tap's time is that of its line in the app's Log, since the
# runner's press spends its own time before the tap lands; the suite prints
# the times from the start of the press too. MUXIFY_E2E_TRACE=<folder> also records three mounts of the bar
# on the Terminal View as bar-<n>.trace.
#
# MUXIFY_E2E_SHOTS=<folder> saves codex-tool-card.png, codex-question-card.png,
# codex-question-handed.png, codex-question-terminal.png, codex-aborted.png
# answer-here-bar.png and answer-here-bar-wide.png (lines as wide as the Pane
# under the bar).

DESKTOP=$(cd "$(dirname "${MUXIFY_E2E_MUXIFY:-/}")" 2>/dev/null && git rev-parse --show-toplevel 2>/dev/null)
CODEX_HOOKS=${MUXIFY_E2E_CODEX_HOOKS:-$DESKTOP/extensions/codex}
CODEX_HOOK=$CODEX_HOOKS/muxify-approval.sh
CODEX_STATUS_HOOK=$CODEX_HOOKS/muxify-status.sh
[ -f "$CODEX_HOOK" ] && [ -f "$CODEX_STATUS_HOOK" ] || { echo "no Codex hooks in $CODEX_HOOKS: set MUXIFY_E2E_CODEX_HOOKS"; exit 1; }
: "${MUXIFY_E2E_FIXTURES:=$DESKTOP/Packages/MuxifyCore/Tests/MuxifyCoreTests/Fixtures}"
export MUXIFY_E2E_FIXTURES
CONVERSATION_ID=$CODEX_CONVERSATION_ID

seed_kite || fail "could not seed Kite"
DAEMON_PANE=$(tmux display -p -t 0:0.0 '#{pane_id}')

agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 25000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Dev Host"
agent-device press 'label="Host Dev Host"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Topic Kite"' 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Topic Kite on the Host Screen"
agent-device press 'label="Topic Kite"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
# The Header offers the Chat View once the Host has read the Codex report and the rollout. A Pane opens in its last
# view, so the suite turns the Chat View on when Kite opens in the Terminal View.
poll 'has chat-view || says "Chat View"' 30 >/dev/null || fail "the Header has no Chat View icon for the Codex Pane"
has chat-view || agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null || fail "Kite did not open in the Chat View"
until_true '[ -x "$MUXIFY_E2E_ROOT/home/.local/bin/muxify" ]' 60 || echo "note: no Host CLI install seen in 60 s"
sleep 2
until_true watched 10 || fail "the Chat View holds no presence file of the Codex conversation"

card_up() { has approval-card; }
card_gone() { ! has approval-card; }
bar_up() { has approval-bar-answer-here; }
bar_gone() { ! has approval-bar-answer-here; }
show_terminal() {
  agent-device press 'label="Terminal View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  poll '! has chat-view' 5 >/dev/null || fail "the Header did not show the Terminal View"
  until_true '! watched' 10 || fail "the Terminal View kept the presence file"
}
show_chat() {
  agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  poll 'has chat-view' 5 >/dev/null || fail "the Chat View did not come back"
  until_true watched 10 || fail "the Chat View holds no presence file again"
}

# A user prompt and the shell call it asks for, as Codex writes them, then the status hook and the approval hook of
# a PermissionRequest for that command, the hook in the background. $1 names the hook's files in $HOOKS. Sets $CALL.
codex_hook() {
  local name=$1 command="touch $MUXIFY_E2E_ROOT/c-$1"
  CALL="call_e2e_${RANDOM}${RANDOM}"
  append_codex \
    "$(python3 -c 'import json, sys; print(json.dumps(dict(type="event_msg", payload=dict(type="user_message", message="run " + sys.argv[1]))))' "$command")" \
    "$(python3 -c 'import json, sys; print(json.dumps(dict(type="response_item", payload=dict(type="function_call", name="exec_command", call_id=sys.argv[1], arguments=json.dumps(dict(cmd=sys.argv[2]))))))' "$CALL" "$command")"
  codex_status PermissionRequest
  python3 -c 'import json, sys, uuid; print(json.dumps(dict(session_id=sys.argv[1], turn_id=str(uuid.uuid4()), transcript_path=sys.argv[2], cwd=sys.argv[3],
    hook_event_name="PermissionRequest", model="gpt-6-luna", permission_mode="default", tool_name="Bash",
    tool_input=dict(command=sys.argv[4], description="May I make a file for the check?"))))' \
    "$CODEX_CONVERSATION_ID" "$CODEX_ROLLOUT" "$MUXIFY_E2E_ROOT/Kite" "$command" >"$HOOKS/$name.json"
  rm -f "$HOOKS/$name.exit"
  HOOK_START=$(now_ms)
  ( HOME=$SANDBOX_HOME TMUX_PANE=$DAEMON_PANE sh "$CODEX_HOOK" <"$HOOKS/$name.json" >"$HOOKS/$name.out" 2>"$HOOKS/$name.err"
    echo $? >"$HOOKS/$name.code"; now_ms >"$HOOKS/$name.end"; mv "$HOOKS/$name.code" "$HOOKS/$name.exit" ) &
  HOOK_PID=$!
  HOOK_PIDS+=("$HOOK_PID")
  echo "$name start $HOOK_START" >>"$HOOKS/times"
}
# The output of the last call, as Codex writes it when the command ran or the terminal answered.
codex_output() {
  append_codex "$(python3 -c 'import json, sys; print(json.dumps(dict(type="response_item", payload=dict(type="function_call_output", call_id=sys.argv[1], output=sys.argv[2]))))' "$CALL" "${1:-}")"
  codex_status PostToolUse
}
# Whether the node whose label holds $1 is above a node whose label is exactly $2, on the last snapshot.
above() {
  python3 - "$SNAPSHOT" "$1" "$2" <<'PY'
import json, sys
nodes = [n for n in json.load(open(sys.argv[1]))["data"]["nodes"] if n.get("rect")]
top = max((n["rect"]["y"] for n in nodes if sys.argv[2] in str(n.get("label") or "")), default=None)
sys.exit(0 if top is not None and any(n["rect"]["y"] > top and str(n.get("label") or "") == sys.argv[3] for n in nodes) else 1)
PY
}
# The hook's exit, in ms after $2.
exit_after() { echo $(( $(cat "$HOOKS/$1.end") - $2 )); }

echo "== C1  Codex tool: the card, and Allow"
codex_hook allow
ms=$(poll card_up 2 "$HOOK_START") || fail "no card within 2 s of the hook's start"
words_of approval-title | grep -qF 'Run `touch' || fail "the title is '$(words_of approval-title)'"
for option in allow deny terminal; do has "approval-option-$option" || fail "the card has no option $option"; done
has approval-option-always && fail "the Codex card offers Always"
has approval-terminal-waits || fail "the card does not say that the terminal waits"
says "Answer the Approval first" || fail "Send is on while the card is open"
shot codex-tool-card
press approval-option-allow
hook_ends allow 5 || fail "the hook did not end after Allow"
[ "$(hook_out allow)" = "$ALLOW" ] || fail "the hook printed '$(hook_out allow)'"
poll card_gone 2 >/dev/null || fail "the card stayed 2 s after its answer"
codex_output
echo "ok: card in $ms ms with the terminal waits line, allow printed, card gone"

echo "== C2  Codex deny with text"
codex_hook deny
poll card_up 5 >/dev/null || fail "no card"
press approval-option-deny
poll 'has approval-text' 5 >/dev/null || fail "Deny… opened no text sheet"
fill approval-text "SENTINEL-CODEX, not here" || fail "could not type into the sheet"
poll '[[ "$(words_of approval-text)" == *"SENTINEL-CODEX, not here"* ]]' 5 >/dev/null || fail "the sheet holds '$(words_of approval-text)'"
press approval-text-send
hook_ends deny 5 || fail "the hook did not end after Send"
python3 -c 'import json, sys; d = json.loads(open(sys.argv[1]).read())["hookSpecificOutput"]["decision"]; sys.exit(0 if d == dict(behavior="deny", message="SENTINEL-CODEX, not here") else 1)' \
  "$HOOKS/deny.out" 2>/dev/null || fail "the hook printed '$(hook_out deny)'"
codex_output "denied"
echo "ok: deny with the text"

echo "== C3  Codex question: read-only, and Answer in Terminal"
QCALL="call_e2e_q${RANDOM}"
QUESTION='{"questions":[{"header":"Colour","id":"colour","question":"Which colour?","options":[{"label":"Red","description":"Choose red."},{"label":"Blue","description":"Choose blue."}]}]}'
append_codex '{"type":"event_msg","payload":{"type":"user_message","message":"ask me a colour"}}' \
  "$(python3 -c 'import json, sys; print(json.dumps(dict(type="response_item", payload=dict(type="function_call", name="request_user_input_async", call_id=sys.argv[1], arguments=sys.argv[2]))))' "$QCALL" "$QUESTION")"
from=$(now_ms)
codex_status PreToolUse "{\"tool_name\":\"request_user_input_async\",\"tool_input\":$QUESTION}"
status_ms=$(( $(now_ms) - from ))
[ "$status_ms" -lt 1000 ] || fail "the status hook of the question took $status_ms ms"
ms=$(poll 'has approval-option-terminal' 5 "$from") || fail "the question did not show as a card"
for control in approval-option-allow approval-option-deny approval-pick-colour-0 approval-pick-0-0 approval-other-0 approval-send-answers approval-terminal-waits; do
  has "$control" && fail "the Codex question has $control"
done
says "Which colour?" || fail "the card does not show the question"
[ -z "$(ls "$MUXIFY_E2E_ROOT/run/approvals" 2>/dev/null)" ] || fail "a hook waits for the read-only question"
shot codex-question-card
press approval-option-terminal
poll '! has chat-view' 3 >/dev/null || fail "Answer in Terminal did not show the Terminal View"
sleep 1
snap
has approval-bar && fail "the Terminal View shows the bar for a question that the terminal shows"
shot codex-question-terminal
agent-device press 'label="Chat View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
poll 'has approval-handed' 5 >/dev/null || fail "the card that stayed does not say that the terminal has it"
shot codex-question-handed
press approval-option-terminal
poll '! has chat-view' 3 >/dev/null || fail "a second Answer in Terminal did not show the Terminal View"
show_chat
CALL=$QCALL codex_output Blue
poll card_gone 3 >/dev/null || fail "the question card stayed after the terminal answered"
echo "ok: the read-only card in $ms ms, the status hook took $status_ms ms, Answer in Terminal showed the terminal twice"

echo "== C4  Interrupt: Esc kills the hook and aborts the turn"
codex_hook interrupt
poll card_up 5 >/dev/null || fail "no card"
from=$(now_ms)
stop_tree "$HOOK_PID"
append_codex '{"type":"event_msg","payload":{"type":"turn_aborted","reason":"interrupted"}}'
# Codex reports the interrupt to its status hook, as the real run of desktop 09 showed with the Status done.
codex_status Interrupt
ms=$(poll card_gone 2 "$from") || fail "the card stayed 2 s after the interrupt"
poll 'above "run touch $MUXIFY_E2E_ROOT/c-interrupt" aborted' 3 >/dev/null || fail "the chat shows no aborted marker after the prompt"
poll '! says "Answer the Approval first"' 3 >/dev/null || fail "Send stayed off after the interrupt"
has composer-to-terminal && fail "the Composer points to the terminal after the interrupt"
shot codex-aborted
echo "ok: the card went $ms ms after the interrupt, the chat shows aborted, and Send is on"

echo "== C5  Bar: another client holds the Approval, and the phone answers here"
show_terminal
WATCHER_ITEMS="$MUXIFY_E2E_ROOT/watcher-items.jsonl"
: >"$WATCHER_ITEMS"
HOME=$SANDBOX_HOME python3 -I "$HERE/lib/watcher.py" watch "$PANE_KITE" "$WATCHER_ITEMS" 2>"$MUXIFY_E2E_ROOT/watcher.err" &
WATCHER=$!
HOOK_PIDS+=("$WATCHER")
until_true watched 10 || fail "the other client holds no presence file"
pings=$(HOME=$SANDBOX_HOME python3 -I "$HERE/lib/watcher.py" ping 10) || fail "no ping baseline"
echo "ping ms: $pings; worst $(echo $pings | worst)"
PING_WORST=$(echo $pings | worst | cut -d. -f1)
bars= heres=
pane_size() { tmux display -p -t "$PANE_KITE" '#{pane_width}x#{pane_height}'; }
for run in $(seq 10); do
  [ "$run" -le 3 ] && trace_start "bar-$run" 8
  [ "$run" = 1 ] && SIZE_BEFORE=$(pane_size)
  codex_hook "bar-$run"
  ms=$(poll bar_up 2 "$HOOK_START") || fail "run $run: no bar within 2 s of the hook's start"
  trace_stop
  bars="$bars $ms"
  words_of approval-bar | grep -qF "Approval open in the Chat View · Answer here" || fail "the bar says '$(words_of approval-bar)'"
  [ -f "$HOOKS/bar-$run.exit" ] && fail "run $run: the hook did not wait while the other client held it"
  if [ "$run" = 1 ]; then
    # The bar lies over the terminal's top rows: it must not take rows, which would resize the Pane for every client.
    [ "$(pane_size)" = "$SIZE_BEFORE" ] || fail "the bar changed the Pane's size from $SIZE_BEFORE to $(pane_size)"
    shot answer-here-bar
    # Lines as wide as the Pane in the top rows, under the bar: its solid background hides them, and its title
    # stays one line.
    cols=${SIZE_BEFORE%x*}
    { printf '\033[H'; for line in 1 2 3; do printf '%*s\r\n' "$cols" '' | tr ' ' "$line"; done; } >"$(tmux display -p -t "$PANE_KITE" '#{pane_tty}')"
    sleep 1
    shot answer-here-bar-wide
  fi
  from=$(now_ms)
  press approval-bar-answer-here
  hook_ends "bar-$run" 5 || fail "run $run: the hook did not end after Answer here"
  [ -z "$(hook_out "bar-$run")" ] || fail "run $run: Answer here made the decision '$(hook_out "bar-$run")'"
  heres="$heres $(exit_after "bar-$run" "$from")"
  echo "bar-$run $from" >>"$HOOKS/taps"
  poll bar_gone 3 >/dev/null || fail "run $run: the bar stayed after Answer here"
  codex_output
done
grep -q '"by": "terminal"' "$WATCHER_ITEMS" || fail "the other client got no approval_closed by terminal"
kill "$WATCHER" 2>/dev/null
until_true '! watched' 10 || fail "the other client's presence file stayed"
echo "hook start to bar ms:$bars; worst $(echo $bars | worst)"
echo "Answer here to hook exit ms:$heres; worst $(echo $heres | worst)"

echo "== C6  Switch: the Terminal View icon gives the Approval back"
switches= flashes=0
show_chat
for run in $(seq 10); do
  codex_hook "switch-$run"
  poll card_up 5 >/dev/null || fail "run $run: no card"
  from=$(now_ms)
  agent-device press 'label="Terminal View"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
  hook_ends "switch-$run" 5 || fail "run $run: the hook did not end after the switch"
  [ -z "$(hook_out "switch-$run")" ] || fail "run $run: the switch made the decision '$(hook_out "switch-$run")'"
  switches="$switches $(exit_after "switch-$run" "$from")"
  echo "switch-$run $from" >>"$HOOKS/taps"
  snap && has approval-bar && flashes=$(( flashes + 1 ))
  poll '! has chat-view' 3 >/dev/null || fail "run $run: the Terminal View did not show"
  poll bar_gone 3 >/dev/null || fail "run $run: the bar stayed after the switch"
  codex_output
  show_chat
done
echo "switch to hook exit ms:$switches; worst $(echo $switches | worst)"
echo "the bar was on the first snapshot after the switch in $flashes of 10 runs"

echo "== C7  Log: the answers' lines, and no title, body or typed text"
LOGS="$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-logs"
LAUNCH=$(basename "$(ls -t "$LOGS"/*.jsonl | head -1)" | cut -d. -f1)
LOG=$(cat "$LOGS/$LAUNCH".*.jsonl)
printf '%s\n' "$LOG" >"$MUXIFY_E2E_ROOT/app.log"
grep -q "with option terminal" <<<"$LOG" || fail "the Log has no line of an answer terminal"
for secret in SENTINEL-CODEX "Which colour" "c-allow" "c-bar-1" "touch $MUXIFY_E2E_ROOT"; do
  grep -qF -- "$secret" <<<"$LOG" && fail "the Log holds '$secret'"
done
echo "ok: the Log names the Approvals and options, and holds no title, body or typed text"

# The runner's press takes its own time before the tap lands: from its start, the times above hold it. The app's Log
# has the time at which the app took the tap: the answer's line for "Answer here", the view's line for the switch.
# The limit holds for the time from that line to the hook's exit.
app_times() {
  python3 - "$MUXIFY_E2E_ROOT/app.log" "$HOOKS" "$1" "$2" <<'PY2'
import json, sys
lines = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
out = []
for line in open(sys.argv[2] + "/taps"):
    name, start = line.split()
    if not name.startswith(sys.argv[3]):
        continue
    at = next(l["at"] for l in lines if l.get("text", "").startswith(sys.argv[4]) and l["at"] >= int(start))
    out.append(str(int(open("%s/%s.end" % (sys.argv[2], name)).read()) - at))
print(" ".join(out))
PY2
}
app_heres=$(app_times bar- "answers Approval") || fail "the Log has no answer line for a run of Answer here"
app_switches=$(app_times switch- "view: Terminal View") || fail "the Log has no view line for a run of the switch"
echo "Answer here, from the app's answer line to hook exit ms: $app_heres; worst $(echo $app_heres | worst)"
echo "switch, from the app's view line to hook exit ms: $app_switches; worst $(echo $app_switches | worst)"
limit=$(( PING_WORST + 500 ))
[ "$limit" -lt 1000 ] || limit=1000
for name in "Answer here" switch; do
  times=$app_heres
  [ "$name" = switch ] && times=$app_switches
  w=$(echo $times | worst)
  [ "$w" -le "$limit" ] || fail "$name to hook exit is $w ms, over $limit ms (1 s, or the worst ping plus 500 ms)"
done

echo
echo "PASS: Codex tool, deny, read-only question, interrupt, Answer here and the switch answered the hook from the phone"
exit 0
