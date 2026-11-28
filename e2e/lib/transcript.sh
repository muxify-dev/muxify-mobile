#!/bin/bash
#
# Seeds a Topic whose Agent Pane has a real Claude Code Transcript, for the e2e
# suites of the Chat View. Source it from a suite that runs in the sandbox (see
# e2e/sandbox.sh); it needs `muxify`, `tmux` and `python3` on the PATH and
# $MUXIFY_E2E_ROOT.
#
#   . "$(dirname "$0")/lib/transcript.sh"
#   seed_ship            # Topic Ship; $PANE_A runs the fake `claude`, $PANE_B the shell
#   append_assistant "text"
#
# The Host finds an Agent by its Pane's command, so the fake Agent is /bin/sleep
# linked as `claude`. It finds the Transcript from the Pane's
# @muxify_agent_transcript option, and only when the file's name ends with the
# conversation id (desktop 02). The Transcript is a copy of MuxifyCore's
# fixture, so its text is real Claude Code output.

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
  tmux send-keys -t "$PANE_A" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
  sleep 1
  tmux set -p -t "$PANE_A" @muxify_agent claude
  tmux set -p -t "$PANE_A" @muxify_agent_status working
  tmux set -p -t "$PANE_A" @muxify_agent_conversation "$CONVERSATION_ID"
  tmux set -p -t "$PANE_A" @muxify_agent_transcript "$TRANSCRIPT"
  PANE_B=$(tmux split-window -h -P -F '#{pane_id}' -t "$PANE_A" "$PLAIN_SHELL")
  tmux select-pane -t "$PANE_A"
  [ -n "$PANE_B" ] || { echo "no second Pane"; return 1; }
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
# $1 is `user` or `assistant`, $2 the text.
append_line() {
  python3 - "$TRANSCRIPT" "$CONVERSATION_ID" "$1" "$2" <<'PY'
import datetime, json, sys, uuid
path, session, role, text = sys.argv[1:5]
base = {"isSidechain": False, "userType": "external", "cwd": "/work", "sessionId": session, "version": "2.1.296",
        "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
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
