#!/bin/bash
#
# Seeds a Topic whose Agent Pane has a real Claude Code Transcript, for the e2e
# suites of the Chat View. Source it from a suite that runs in the sandbox (see
# e2e/sandbox.sh); it needs `muxify`, `tmux` and `python3` on the PATH and
# $MUXIFY_E2E_ROOT.
#
#   . "$(dirname "$0")/lib/transcript.sh"
#   seed_ship            # Topic Ship; $PANE_A runs the fake `claude`, $PANE_B the shell
#                        # (SHIP_AGENT_LINE: the shell line that starts it, when a suite needs another fake)
#   append_assistant "text"
#   seed_fresh           # Topic Fresh; $PANE_FRESH runs the fake `claude` with no conversation yet
#   seed_probe 40        # Topic Probe; $PANE_PROBE runs the fake `claude` with 40 plain rows (probe_turns appends a turn)
#
# The Host finds an Agent by its Pane's command, so the fake Agent is /bin/sleep
# linked as `claude`. It finds the Transcript from the Pane's
# @muxify_agent_transcript option, and only when the file's name ends with the
# conversation id (desktop 02). The Transcript is a copy of MuxifyCore's
# fixture, so its text is real Claude Code output.

. "$(dirname "${BASH_SOURCE[0]}")/../wait.sh"

# Holds when the Pane $1 runs $2: the shell exec'd it, so the Pane's process has $2 as its first argument. A seed
# names the fake Agent only after that, because the Host finds an Agent by its Pane's command.
runs_in_pane() {
  local pid
  pid=$(tmux display -p -t "$1" '#{pane_pid}') || return 1
  case "$(ps -o args= -p "$pid")" in "$2" | "$2 "*) return 0 ;; esac
  return 1
}

# The fixture folder of the desktop repository that built the Host CLI:
# <desktop>/build/host-cli/muxify-darwin-<arch> -> <desktop>/Packages/MuxifyCore/Tests/MuxifyCoreTests/Fixtures
fixture_dir() {
  if [ -n "${MUXIFY_E2E_FIXTURES:-}" ]; then echo "$MUXIFY_E2E_FIXTURES"; return; fi
  local cli=${MUXIFY_E2E_MUXIFY:?Set MUXIFY_E2E_MUXIFY to a Host CLI built from a desktop commit with desktop 01 to 03}
  echo "$(cd "$(dirname "$cli")/../.." && pwd)/Packages/MuxifyCore/Tests/MuxifyCoreTests/Fixtures"
}

TRANSCRIPT_FIXTURE=claude-2.1.296.jsonl
CONVERSATION_ID=3f7cbb06-87e1-4cb6-95af-19b5e4b63062

# A shell Pane that matches the sandbox's own prompt.
PLAIN_SHELL="env PS1='\$ ' BASH_SILENCE_DEPRECATION_WARNING=1 bash --noprofile --norc"

# Makes Topic Ship with one Session, and in its Window 0 two Panes: $PANE_A runs
# the fake `claude` with the fixture Transcript, $PANE_B runs the shell. Sets
# $SHIP (the Topic id), $PANE_A, $PANE_B and $TRANSCRIPT.
seed_ship() {
  local fixtures
  fixtures=$(fixture_dir)
  [ -f "$fixtures/$TRANSCRIPT_FIXTURE" ] || { echo "no Transcript fixture at $fixtures/$TRANSCRIPT_FIXTURE"; return 1; }
  [ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
  SHIP=$(muxify topic new Ship --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  mkdir -p "$MUXIFY_E2E_ROOT/Ship"
  muxify topic add-session "$MUXIFY_E2E_ROOT/Ship" --topic "$SHIP" --json >/dev/null || return 1
  PANE_A=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Ss]hip\// { print $2; exit }')
  [ -n "$PANE_A" ] || { echo "no Pane in the Session of Ship"; return 1; }
  mkdir -p "$MUXIFY_E2E_ROOT/transcripts"
  TRANSCRIPT="$MUXIFY_E2E_ROOT/transcripts/$CONVERSATION_ID.jsonl"
  cp "$fixtures/$TRANSCRIPT_FIXTURE" "$TRANSCRIPT"
  tmux send-keys -t "$PANE_A" "${SHIP_AGENT_LINE:-exec $MUXIFY_E2E_ROOT/claude 100000}" Enter
  wait_until 10 "the fake claude in PANE_A" runs_in_pane "$PANE_A" "$MUXIFY_E2E_ROOT/claude" || return 1
  tmux set -p -t "$PANE_A" @muxify_agent claude
  tmux set -p -t "$PANE_A" @muxify_agent_status working
  tmux set -p -t "$PANE_A" @muxify_agent_conversation "$CONVERSATION_ID"
  tmux set -p -t "$PANE_A" @muxify_agent_transcript "$TRANSCRIPT"
  PANE_B=$(tmux split-window -h -P -F '#{pane_id}' -t "$PANE_A" "$PLAIN_SHELL")
  tmux select-pane -t "$PANE_A"
  [ -n "$PANE_B" ] || { echo "no second Pane"; return 1; }
}

# Makes Topic Fresh with one Session whose Pane $PANE_FRESH runs the fake `claude` as an Agent that has no
# conversation yet: the Host says an Agent runs there and gives it no conversation id. Sets $FRESH and $PANE_FRESH.
seed_fresh() {
  [ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
  FRESH=$(muxify topic new Fresh --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  mkdir -p "$MUXIFY_E2E_ROOT/Fresh"
  muxify topic add-session "$MUXIFY_E2E_ROOT/Fresh" --topic "$FRESH" --json >/dev/null || return 1
  PANE_FRESH=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Ff]resh\// { print $2; exit }')
  [ -n "$PANE_FRESH" ] || { echo "no Pane in the Session of Fresh"; return 1; }
  tmux send-keys -t "$PANE_FRESH" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
  wait_until 10 "the fake claude in PANE_FRESH" runs_in_pane "$PANE_FRESH" "$MUXIFY_E2E_ROOT/claude" || return 1
  tmux set -p -t "$PANE_FRESH" @muxify_agent claude
  tmux set -p -t "$PANE_FRESH" @muxify_agent_status idle
}

# The text of the last assistant Entry that the Host reads from the Transcript.
last_assistant_text() {
  muxify agent conversation "$PANE_A" --role assistant --full --json | python3 -c '
import json, sys
lines = [json.loads(line) for line in sys.stdin if line.strip()]
entries = [line for line in lines if line.get("role") == "assistant"]
print(entries[-1]["text"] if entries else "")'
}

# Appends one line to the Transcript, in the shape of Claude Code 2.1.296.
# $1 is `user` or `assistant`, $2 the text, and $3 the age in seconds.
append_line() {
  python3 - "$TRANSCRIPT" "$CONVERSATION_ID" "$1" "$2" "${3:-0}" <<'PY'
import datetime, json, sys, uuid
path, session, role, text, age = sys.argv[1:]
timestamp = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=int(age))
base = {"isSidechain": False, "userType": "external", "cwd": "/work", "sessionId": session, "version": "2.1.296",
        "timestamp": timestamp.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "uuid": str(uuid.uuid4()), "parentUuid": None}
if role == "user":
    line = {**base, "type": "user", "message": {"role": "user", "content": text}}
else:
    line = {**base, "type": "assistant", "message": {"id": "msg_" + base["uuid"][:8], "type": "message", "role": "assistant",
            "content": [{"type": "text", "text": text}]}}
with open(path, "a") as out:
    out.write(json.dumps(line) + "\n")
PY
}
append_user() { append_line user "$1"; }
append_assistant() { append_line assistant "$1"; }

LONG_CONVERSATION_ID=8d1e2f3a-4b5c-4d6e-8f70-819203a4b5c6

# Makes Topic Long with one Session whose Pane $PANE_LONG runs the fake `claude`
# with a Transcript of 604 Entries (e2e/lib/long-transcript.py): older pages,
# a 400 KB and a 1 MB tool result, and a sub-agent. Sets $LONG and $PANE_LONG.
seed_long() {
  [ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
  LONG=$(muxify topic new Long --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  # In the Claude Code folder of the sandbox's Host, as Claude Code writes it: a Host CLI from before desktop
  # 2fe7e57a finds a sub-agent's file only beside a parent Transcript in that folder.
  local folder="$MUXIFY_E2E_ROOT/claude-config/projects/-Long"
  mkdir -p "$MUXIFY_E2E_ROOT/Long" "$folder"
  muxify topic add-session "$MUXIFY_E2E_ROOT/Long" --topic "$LONG" --json >/dev/null || return 1
  PANE_LONG=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Ll]ong\// { print $2; exit }')
  [ -n "$PANE_LONG" ] || { echo "no Pane in the Session of Long"; return 1; }
  local transcript="$folder/$LONG_CONVERSATION_ID.jsonl"
  python3 -I "$(dirname "${BASH_SOURCE[0]}")/long-transcript.py" "$transcript" "$LONG_CONVERSATION_ID" || return 1
  # The Pane's Scrollback has as many lines, for the Terminal View's baseline of the same scroll.
  python3 -I -c 'import sys; print("\n".join("SCROLLBACK-%d a line" % i for i in range(1000)))' >"$MUXIFY_E2E_ROOT/Long/scrollback.txt"
  tmux send-keys -t "$PANE_LONG" "cat $MUXIFY_E2E_ROOT/Long/scrollback.txt; exec $MUXIFY_E2E_ROOT/claude 100000" Enter
  wait_until 10 "the fake claude in PANE_LONG" runs_in_pane "$PANE_LONG" "$MUXIFY_E2E_ROOT/claude" || return 1
  tmux set -p -t "$PANE_LONG" @muxify_agent claude
  tmux set -p -t "$PANE_LONG" @muxify_agent_status working
  tmux set -p -t "$PANE_LONG" @muxify_agent_conversation "$LONG_CONVERSATION_ID"
  tmux set -p -t "$PANE_LONG" @muxify_agent_transcript "$transcript"
}

PROBE_CONVERSATION_ID=5c0ffee0-7a1e-4b2d-9c3e-0f1a2b3c4d5e

# Makes Topic Probe with one Session whose Pane $PANE_PROBE runs the fake `claude` with a Transcript of its own
# ($PROBE_TRANSCRIPT): one user line and $1 assistant lines "PROBE-ROW-<n> a row to read", plain text only.
# Sets $PROBE and $PANE_PROBE. probe_append and probe_turns write to it.
seed_probe() {
  [ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
  PROBE=$(muxify topic new Probe --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  mkdir -p "$MUXIFY_E2E_ROOT/Probe" "$MUXIFY_E2E_ROOT/transcripts"
  muxify topic add-session "$MUXIFY_E2E_ROOT/Probe" --topic "$PROBE" --json >/dev/null || return 1
  PANE_PROBE=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Pp]robe\// { print $2; exit }')
  [ -n "$PANE_PROBE" ] || { echo "no Pane in the Session of Probe"; return 1; }
  PROBE_TRANSCRIPT="$MUXIFY_E2E_ROOT/transcripts/$PROBE_CONVERSATION_ID.jsonl"
  : >"$PROBE_TRANSCRIPT"
  probe_append user "Read the build log"
  local i
  for i in $(seq "$1"); do probe_append assistant "PROBE-ROW-$i a row to read"; done
  tmux send-keys -t "$PANE_PROBE" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
  wait_until 10 "the fake claude in PANE_PROBE" runs_in_pane "$PANE_PROBE" "$MUXIFY_E2E_ROOT/claude" || return 1
  tmux set -p -t "$PANE_PROBE" @muxify_agent claude
  tmux set -p -t "$PANE_PROBE" @muxify_agent_status working
  tmux set -p -t "$PANE_PROBE" @muxify_agent_conversation "$PROBE_CONVERSATION_ID"
  tmux set -p -t "$PANE_PROBE" @muxify_agent_transcript "$PROBE_TRANSCRIPT"
}
probe_append() { TRANSCRIPT=$PROBE_TRANSCRIPT CONVERSATION_ID=$PROBE_CONVERSATION_ID append_line "$@"; }

# Appends a part of an Agent turn to Probe's Transcript, its lines 0.4 s apart, in the shape of Claude Code 2.1.296.
# `start`: a text and a Bash tool use with a long command, which runs. `end`: the tool's result of 40 lines and a
# Markdown answer with marks, a list and a code block, which the native list draws (stage 3 of ADR 0072).
probe_turns() {
  python3 - "$PROBE_TRANSCRIPT" "$PROBE_CONVERSATION_ID" "$1" <<'PY'
import datetime, json, sys, time, uuid
path, session, part = sys.argv[1:]
def line(role, content):
    base = {"isSidechain": False, "userType": "external", "cwd": "/work", "sessionId": session, "version": "2.1.296",
            "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "uuid": str(uuid.uuid4()), "parentUuid": None}
    if role == "user":
        return {**base, "type": "user", "message": {"role": "user", "content": content}}
    return {**base, "type": "assistant", "message": {"id": "msg_" + base["uuid"][:8], "type": "message", "role": "assistant", "content": content}}
text = lambda t: [{"type": "text", "text": t}]
command = "make build " + " ".join(f"PROBE_FLAG_{n}=on" for n in range(1, 25))
# The row cuts its line after 119 UTF-16 units, inside this emoji: half of one made the native list refuse every row.
command = command[:118] + "\U0001F7E2" + command[118:]
result = "\n".join(f"PROBE-LOG line {n} of the build" for n in range(1, 41))
if part == "start":
    turn = [line("assistant", text("PROBE-TURN-1 I read the build log.")),
            line("assistant", [{"type": "tool_use", "id": "toolu_probe1", "name": "Bash", "input": {"command": command}}])]
else:
    turn = [line("user", [{"tool_use_id": "toolu_probe1", "type": "tool_result", "content": result, "is_error": False}]),
            line("assistant", text("PROBE-TURN-4 The build is **green** now. It built every target with each flag on.\n\n"
                                   "- every target built with `make build`\n- no step of it wrote a *warning* to the log\n\n"
                                   "```sh\nmake build\nmake test\n```\n\nRun the tests next."))]
for n, entry in enumerate(turn):
    if n:
        time.sleep(0.4)
    with open(path, "a") as out:
        out.write(json.dumps(entry) + "\n")
PY
}

CODEX_FIXTURE=codex-0.170.0.jsonl
CODEX_CONVERSATION_ID=01a21254-f04b-76e3-9ccf-4dce1499c4e0

# The HOME of the sandbox's sshd, so of the app's Host Server. The Host reads Codex reports from
# $HOME/.local/state/muxify/codex, and so every Codex hook of a suite runs with this HOME, never yours.
SANDBOX_HOME="$MUXIFY_E2E_ROOT/home"

# Runs the Codex status hook of the desktop worktree as Codex does, with the event $1 and more JSON fields in $2
# (an object, or {}), so the report names the conversation, its Status and its rollout.
codex_status() {
  local body more=${2:-}
  [ -n "$more" ] || more='{}'
  body=$(python3 -c 'import json, sys; print(json.dumps(dict(session_id=sys.argv[1], transcript_path=sys.argv[2], hook_event_name=sys.argv[3], **json.loads(sys.argv[4]))))' \
    "$CODEX_CONVERSATION_ID" "$CODEX_ROLLOUT" "$1" "$more")
  printf '%s' "$body" | HOME=$SANDBOX_HOME sh "$CODEX_STATUS_HOOK"
}

# Makes Topic Kite with one Session whose Pane $PANE_KITE runs a fake `codex` with a copy of MuxifyCore's Codex
# 0.170.0 rollout. Codex finds no Pane of its own: its TUI puts the conversation id in the Pane's title, and its
# status hook writes a report by conversation (desktop 02 and 09), so the suite does both. Sets $KITE, $PANE_KITE and
# $CODEX_ROLLOUT. Needs $CODEX_STATUS_HOOK, the desktop worktree's extensions/codex/muxify-status.sh.
seed_kite() {
  local fixtures
  fixtures=$(fixture_dir)
  [ -f "$fixtures/$CODEX_FIXTURE" ] || { echo "no Codex rollout fixture at $fixtures/$CODEX_FIXTURE"; return 1; }
  # tmux names a Pane's command after its process, so the fake TUI is a program built with that name. A link to
  # /bin/sleep runs as sleep, and macOS kills a copy of a system binary.
  [ -x "$MUXIFY_E2E_ROOT/codex" ] || printf '#include <stdlib.h>\n#include <unistd.h>\nint main(int c, char **v) { sleep(c > 1 ? atoi(v[1]) : 600); return 0; }\n' \
    | cc -x c -o "$MUXIFY_E2E_ROOT/codex" - || return 1
  KITE=$(muxify topic new Kite --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  mkdir -p "$MUXIFY_E2E_ROOT/Kite"
  muxify topic add-session "$MUXIFY_E2E_ROOT/Kite" --topic "$KITE" --json >/dev/null || return 1
  PANE_KITE=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Kk]ite\// { print $2; exit }')
  [ -n "$PANE_KITE" ] || { echo "no Pane in the Session of Kite"; return 1; }
  CODEX_ROLLOUT="$SANDBOX_HOME/.codex/sessions/2026/11/30/rollout-2026-11-30T08-00-00-$CODEX_CONVERSATION_ID.jsonl"
  mkdir -p "$(dirname "$CODEX_ROLLOUT")"
  cp "$fixtures/$CODEX_FIXTURE" "$CODEX_ROLLOUT"
  tmux send-keys -t "$PANE_KITE" "exec $MUXIFY_E2E_ROOT/codex 100000" Enter
  sleep 1
  tmux select-pane -t "$PANE_KITE" -T "$CODEX_CONVERSATION_ID | codex"
  codex_status UserPromptSubmit
}

# Appends Codex records to the rollout, each a JSON object in an argument, with a timestamp of now.
append_codex() {
  python3 - "$CODEX_ROLLOUT" "$@" <<'PY'
import datetime, json, sys
stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
with open(sys.argv[1], "a") as out:
    for record in sys.argv[2:]:
        out.write(json.dumps(dict(timestamp=stamp, **json.loads(record))) + "\n")
PY
}
