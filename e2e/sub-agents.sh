#!/bin/bash
# e2e: seam:conversation
#
# The Status row's count of sub-agents that work, and the sheet that lists them,
# against a sandboxed Muxify on this Mac (see e2e/sandbox.sh).
#
#   ios-sim run iphone -- bash e2e/sub-agents.sh
#
# Topic Crew has one Pane whose Transcript has four Agent calls: three with no
# result yet (they work) and one with its result (it is done).
#
#   1  the Chat View opens, and its Status row says "3 sub-agents active" and is a button
#   2  a tap on the Status row opens a sheet with one row for each of the three
#   3  a tap on a row closes the sheet and opens that sub-agent's own chat
#
# The Host CLI of the desktop branch sends `thread_activity`, so each row also
# says "Used 0 tools". A call with no result counts as running without it too.

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
CONVERSATION_ID=5c0de0aa-1111-4222-8333-444455556666

fail() { echo "FAIL: $*"; agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

snap_once() {
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$SNAPSHOT" 2>/dev/null \
    && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 15 "a snapshot of the screen" snap_once; }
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
until_true() { wait_until "${2:-10}" "$1" eval "$1"; }
shot() { [ -z "${MUXIFY_E2E_SHOTS:-}" ] || { mkdir -p "$MUXIFY_E2E_SHOTS"; agent-device screenshot "$MUXIFY_E2E_SHOTS/$1.png" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }; }

seed_crew() {
  [ -e "$MUXIFY_E2E_ROOT/claude" ] || ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
  local topic folder pane
  topic=$(muxify topic new Crew --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  folder="$MUXIFY_E2E_ROOT/claude-config/projects/-Crew"
  mkdir -p "$MUXIFY_E2E_ROOT/Crew" "$folder"
  muxify topic add-session "$MUXIFY_E2E_ROOT/Crew" --topic "$topic" --json >/dev/null || return 1
  pane=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Cc]rew\// { print $2; exit }')
  [ -n "$pane" ] || { echo "no Pane in the Session of Crew"; return 1; }
  python3 -I - "$folder/$CONVERSATION_ID.jsonl" "$CONVERSATION_ID" <<'PY' || return 1
import json, os, sys
path, session = sys.argv[1:3]
stamp = 0
def base():
    global stamp
    stamp += 1
    return {"isSidechain": False, "userType": "external", "cwd": "/work", "sessionId": session, "version": "2.1.296",
            "timestamp": "2026-12-01T10:00:%02d.000Z" % stamp, "uuid": "00000000-0000-4000-8000-%012d" % stamp, "parentUuid": None}
def assistant(content):
    return {**base(), "type": "assistant", "message": {"id": "msg_%d" % stamp, "type": "message", "role": "assistant", "content": content}}
records = [{**base(), "type": "user", "message": {"role": "user", "content": "Look at the parser from four sides"}}]
folder = os.path.splitext(path)[0] + "/subagents"
os.makedirs(folder, exist_ok=True)
for n, (name, done) in enumerate([("Find callers", False), ("Read the tests", False), ("Check the docs", False), ("Count the files", True)]):
    agent, call = "a1b2c3d4e5f6%04d" % n, "toolu_CREW%04d" % n
    records.append(assistant([{"type": "tool_use", "id": call, "name": "Agent", "input": {"description": name, "subagent_type": "Explore", "prompt": name}}]))
    if done:
        records.append({**base(), "type": "user", "message": {"role": "user", "content": [{"tool_use_id": call, "type": "tool_result", "content": "Done.", "is_error": False}]}})
    with open("%s/agent-%s.meta.json" % (folder, agent), "w") as out:
        json.dump({"agentType": "Explore", "description": name, "toolUseId": call, "finished": done}, out)
    with open("%s/agent-%s.jsonl" % (folder, agent), "w") as out:
        out.write(json.dumps({**base(), "isSidechain": True, "agentId": agent, "type": "user", "message": {"role": "user", "content": "SUB-%d %s" % (n, name)}}) + "\n")
with open(path, "w") as out:
    for record in records:
        out.write(json.dumps(record) + "\n")
PY
  tmux send-keys -t "$pane" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
  # exec replaces the shell, so the Pane's command stops being the shell: claude is a link to sleep.
  wait_until 10 "the Pane to run claude" eval "tmux display-message -p -t $pane '#{pane_current_command}' | grep -Eq '^(claude|sleep)\$'" || return 1
  tmux set -p -t "$pane" @muxify_agent claude
  tmux set -p -t "$pane" @muxify_agent_status working
  tmux set -p -t "$pane" @muxify_agent_conversation "$CONVERSATION_ID"
  tmux set -p -t "$pane" @muxify_agent_transcript "$folder/$CONVERSATION_ID.jsonl"
}

# The app's Settings for this run: the Chat View on (it is off by default) and the Board tab, where Topics are.
python3 - "$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}" "$APP" data)/Documents/muxify-settings.json" <<'PY2'
import json, os, sys
path = sys.argv[1]
settings = json.load(open(path)) if os.path.exists(path) else {}
settings.pop("hostScreenTabs", None)
settings["openInChatView"] = True
json.dump(settings, open(path, "w"))
PY2

seed_crew || fail "could not seed Topic Crew"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 25000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Dev Host"
agent-device press 'label="Host Dev Host"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Topic Crew"' 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Topic Crew on the Host Screen"
agent-device press 'label="Topic Crew"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1

echo "== 1  the Status row counts the sub-agents that work"
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "Crew has no Chat View"
until_true 'shows "Look at the parser from four sides"' 10 || fail "the first Entry of Crew is not on screen"
agent-device react-native dismiss-overlay "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true 'snap && texts | grep -q "3 sub-agents active$"' 10 || { shot status-fail; snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "the Status row does not say 3 sub-agents active"; }
snap && python3 - "$SNAPSHOT" <<'PY2' || fail "the Status row is no button"
import json, sys
nodes = [n for n in json.load(open(sys.argv[1]))["data"]["nodes"] if str(n.get("label", "")).endswith("3 sub-agents active")]
print("status nodes:", [(n.get("type"), n.get("role"), n.get("hittable")) for n in nodes])
sys.exit(0 if any("button" in str(n.get("type", "")).lower() + str(n.get("role", "")).lower() for n in nodes) else 1)
PY2
shot sub-agents-status
echo "ok: the Status row says 3 sub-agents active and is a button"

echo "== 2  a tap opens the list"
agent-device press 'id="chat-status"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Status row to press"
agent-device wait 'id="sub-agents-sheet"' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Status row opened no sheet"
until_true 'snap && [ "$(texts | grep -c "^Agent · Explore, ")" = 3 ]' 10 || { snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "the sheet does not list the three sub-agents"; }
snap; texts | grep -q "Count the files" && fail "the sheet lists the sub-agent that is done"
shot sub-agents-sheet
echo "ok: the sheet lists three sub-agents, and not the one that is done"

echo "== 3  a tap on one opens its chat"
agent-device press 'label="Agent · Explore, Read the tests, Used 0 tools"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no row for Read the tests"
agent-device wait 'id="chat-thread"' 8000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the row opened no sub-agent chat"
agent-device is text 'id="thread-name"' "Read the tests" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the chat is not the sub-agent's"
until_true 'shows "SUB-1 Read the tests"' 10 || fail "the sub-agent's own rows are not on screen"
exists() { agent-device is exists "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
exists 'id="sub-agents-sheet"' && fail "the sheet is still open"
shot sub-agents-thread
echo "ok: the sub-agent's own chat"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
echo "PASS"
