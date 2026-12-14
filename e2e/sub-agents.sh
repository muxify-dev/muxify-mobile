#!/bin/bash
# e2e: seam:conversation
# e2e proves: `src/components/sub-agents-sheet.tsx` `src/app/chat-thread.tsx` `src/navigation/chat-thread-route.ts` `src/components/chat-view.tsx` `modules/chat-list/*` `src/components/chat-list.tsx` `e2e/lib/chat-engine.sh`
#
# The Status row's count of sub-agents that work, and the sheet that lists them,
# against a sandboxed Muxify on this Mac (see e2e/sandbox.sh).
#
#   scripts/ios-sim run iphone -- bash e2e/sub-agents.sh
#
# Topic Crew has one Pane whose Transcript has four Agent calls: three with no
# result yet (they work) and one with its result (it is done). The first of them,
# Find callers, started a sub-agent of its own, Read the parser, which works too.
# The Host decides which sub-agents run and sends the list; the app only draws it.
#
#   1  the Chat View opens, and its Status row says "4 sub-agents active" and is a button
#   2  a tap on the Status row opens a sheet with one row for each of the four, the nested one under its parent
#   3  a tap on a row closes the sheet and opens that sub-agent's own chat
#   4  in that chat, the row of the sub-agent it started says that it works, from the Pane's list, and opens its chat

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/wait.sh"
. "$HERE/lib/chat-engine.sh"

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
    own = [{**base(), "isSidechain": True, "agentId": agent, "type": "user", "message": {"role": "user", "content": "SUB-%d %s" % (n, name)}}]
    if n == 0:
        # Find callers started a sub-agent of its own, which has no result yet: it works.
        nested, nested_call = "a1b2c3d4e5f6ffff", "toolu_CREWNEST"
        own.append({**assistant([{"type": "tool_use", "id": nested_call, "name": "Agent", "input": {"description": "Read the parser", "subagent_type": "general-purpose", "prompt": "Read the parser"}}]),
                    "isSidechain": True, "agentId": agent})
        with open("%s/agent-%s.meta.json" % (folder, nested), "w") as out:
            json.dump({"agentType": "general-purpose", "description": "Read the parser", "toolUseId": nested_call, "parentAgentId": agent}, out)
        with open("%s/agent-%s.jsonl" % (folder, nested), "w") as out:
            out.write(json.dumps({**base(), "isSidechain": True, "agentId": nested, "type": "user", "message": {"role": "user", "content": "NESTED Read the parser"}}) + "\n")
    with open("%s/agent-%s.jsonl" % (folder, agent), "w") as out:
        for record in own:
            out.write(json.dumps(record) + "\n")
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

# The app's Settings for this run: the Chat View on (it is off by default) and the Board tab, where Topics are. The
# Status row is in the native list's Bottom Slot, or in the React Native list with MUXIFY_E2E_CHAT_ENGINE=react-native.
python3 - "$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}" "$APP" data)/Documents/muxify-settings.json" <<'PY2'
import json, os, sys
path = sys.argv[1]
settings = json.load(open(path)) if os.path.exists(path) else {}
settings.pop("hostScreenTabs", None)
settings["openInChatView"] = True
settings["nativeChatList"] = os.environ["CHAT_ENGINE"] == "native"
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
until_true 'snap && texts | grep -q "4 sub-agents active$"' 10 || { shot status-fail; snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "the Status row does not say 4 sub-agents active"; }
# The row's button role is proved in src/components/chat-view.test.tsx: agent-device's snapshot gives its node the
# type Button in one snapshot and Other in the next. Step 2 taps it.
shot sub-agents-status
echo "ok: the Status row says 4 sub-agents active, the nested one too"

echo "== 2  a tap opens the list"
agent-device press 'id="chat-status"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no Status row to press"
agent-device wait 'id="sub-agents-sheet"' 5000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Status row opened no sheet"
until_true 'snap && [ "$(texts | grep -c "^Explore, ")" = 3 ]' 10 || { snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "the sheet does not list the three sub-agents of the Pane's Agent"; }
snap; texts | grep -qx "general-purpose, Read the parser, working" || fail "the sheet does not list the nested sub-agent"
texts | grep -q "Count the files" && fail "the sheet lists the sub-agent that is done"
# The nested one comes right after its parent.
texts | grep -E "^(Explore|general-purpose), " | head -2 | tr '\n' '|' | grep -qx "Explore, Find callers, Used 0 tools, now using Agent · Read the parser|general-purpose, Read the parser, working|" \
  || fail "the nested sub-agent is not under its parent"
shot sub-agents-sheet
echo "ok: the sheet lists four sub-agents, the nested one under its parent, and not the one that is done"

echo "== 3  a tap on one opens its chat"
# Find callers waits on the call that started Read the parser, so the Host says that it uses Agent now.
# The id keeps the press on the row: when agent-device falls back to its XCTest snapshot, the list's containers take
# the label of their first row too, and the label alone matches three elements.
agent-device press 'id="sub-agent-row" label="Explore, Find callers, Used 0 tools, now using Agent · Read the parser"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no row for Find callers"
agent-device wait 'id="chat-thread"' 8000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the row opened no sub-agent chat"
agent-device is text 'id="thread-name"' "Find callers" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the chat is not the sub-agent's"
until_true 'shows "SUB-0 Find callers"' 10 || fail "the sub-agent's own rows are not on screen"
exists() { agent-device is exists "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
exists 'id="sub-agents-sheet"' && fail "the sheet is still open"
shot sub-agents-thread
echo "ok: the sub-agent's own chat"

echo "== 4  the sub-agent it started works, and opens"
until_true 'shows "Agent · general-purpose, Read the parser, working"' 10 \
  || { snap; texts | tr '\n' '|' | cut -c1-900; echo; fail "the nested sub-agent's row does not say that it works"; }
agent-device press 'label="Agent · general-purpose, Read the parser, working"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "no row for Read the parser"
until_true 'shows "NESTED Read the parser"' 10 || fail "the nested sub-agent's own rows are not on screen"
agent-device is text 'id="thread-name"' "Read the parser" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the chat is not the nested sub-agent's"
shot sub-agents-nested
echo "ok: the nested sub-agent's own chat"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
echo "PASS"
