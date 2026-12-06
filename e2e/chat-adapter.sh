#!/bin/bash
# e2e: seam:chat-adapter
#
# An Agent that brings its own Chat Adapter, against a sandboxed Muxify on this Mac (see e2e/sandbox.sh).
#
#   MUXIFY_HOST_CLI_DIR=<desktop repo>/build/host-cli ios-sim run iphone -- bash e2e/chat-adapter.sh
#
# Topic Adapter has one Pane whose `@muxify_agent` is `fakeagent`. The Config gives that Agent an Adapter,
# e2e/lib/fake_adapter.py, which keeps 3 Entries, takes `say`, and logs each request that it gets.
#
#   1  the Chat View shows the Adapter's Entries
#   2  Send gives the text to the Adapter as a Say, not as a paste, and its Entry takes the Pending Message's place
#   3  while the Adapter cannot start, the Chat View shows its reason in place of the chat, and Send is off
#   4  when the Adapter starts again, the chat comes back

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
REQUESTS="$MUXIFY_E2E_ROOT/adapter-requests.log"
STATE="$MUXIFY_E2E_ROOT/adapter-state"
OUT="$MUXIFY_E2E_ROOT/pane.out"
CONFIG="$MUXIFY_E2E_ROOT/config.yaml"
TAGS=$(cat "$CONFIG")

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
exists() { agent-device is exists "$1" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
until_true() { wait_until "${2:-10}" "$1" eval "$1"; }
shot() { [ -z "${MUXIFY_E2E_SHOTS:-}" ] || { mkdir -p "$MUXIFY_E2E_SHOTS"; agent-device screenshot "$MUXIFY_E2E_SHOTS/$1.png" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }; }
screen() { snap; texts | tr '\n' '|' | cut -c1-900; echo; }

# The Pane option @muxify_agent_adapter names a wrapper (desktop ADR 0121), and the wrapper reads fake_adapter.py's
# extra arguments from $MODE at each start: the Host keeps an Adapter's command for its restarts, so a change to the
# option would not reach the next start.
MODE="$MUXIFY_E2E_ROOT/adapter-mode"
adapter_config() {
  printf '#!/bin/sh\nexec python3 -I %q --state %q --log %q $(cat %q) "$@"\n' \
    "$HERE/lib/fake_adapter.py" "$STATE" "$REQUESTS" "$MODE" >"$MUXIFY_E2E_ROOT/adapter.sh"
  : >"$MODE"
  printf '%s\n' "${TAGS%$'\n'}" >"$CONFIG"
}
said() {
  python3 - "$REQUESTS" "$1" <<'PY'
import json, os, sys
path, text = sys.argv[1:]
lines = open(path).read().splitlines() if os.path.exists(path) else []
sys.exit(0 if any(json.loads(line).get("say", {}).get("text") == text for line in lines) else 1)
PY
}

seed_adapter() {
  mkdir -p "$STATE" "$MUXIFY_E2E_ROOT/Adapter"
  adapter_config || return 1
  [ -e "$MUXIFY_E2E_ROOT/fakeagent" ] || ln -s /bin/sleep "$MUXIFY_E2E_ROOT/fakeagent"
  local topic
  topic=$(muxify topic new Adapter --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || return 1
  muxify topic add-session "$MUXIFY_E2E_ROOT/Adapter" --topic "$topic" --json >/dev/null || return 1
  PANE=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Aa]dapter\// { print $2; exit }')
  [ -n "$PANE" ] || { echo "no Pane in the Session of Adapter"; return 1; }
  tmux send-keys -t "$PANE" "exec $MUXIFY_E2E_ROOT/fakeagent 100000" Enter
  wait_until 10 "the Pane to run fakeagent" eval "tmux display-message -p -t $PANE '#{pane_current_command}' | grep -Eq '^(fakeagent|sleep)\$'" || return 1
  # The Pane's tty echoes each paste that reaches it.
  : >"$OUT"
  tmux pipe-pane -O -t "$PANE" "cat >> '$OUT'"
  tmux set -p -t "$PANE" @muxify_agent fakeagent
  tmux set -p -t "$PANE" @muxify_agent_status working
  tmux set -p -t "$PANE" @muxify_agent_conversation fake-conversation-1
  tmux set -p -t "$PANE" @muxify_agent_adapter "[\"sh\",\"$MUXIFY_E2E_ROOT/adapter.sh\"]"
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

seed_adapter || fail "could not seed Topic Adapter"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
agent-device wait 'label="Host Dev Host"' 25000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Dev Host"
agent-device press 'label="Host Dev Host"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device wait 'label="Topic Adapter"' 15000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no Topic Adapter on the Host Screen"
agent-device press 'label="Topic Adapter"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1

echo "== 1  the Chat View shows the Adapter's Entries"
agent-device wait 'id="chat-view"' 20000 "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "the Pane has no Chat View"
agent-device react-native dismiss-overlay "${DEVICE_ARGS[@]}" >/dev/null 2>&1
until_true 'shows "entry 0" && shows "entry 2"' 15 || { screen; fail "the Adapter's Entries are not on screen"; }
shot adapter-entries
echo "ok: the Adapter's Entries show"

echo "== 2  Send is a Say, and its Entry takes the Pending Message's place"
TEXT="SUITE-SAY $$"
agent-device fill 'id="composer-input"' "$TEXT" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not type into the Composer"
# The status glyph of a working Agent turns all the time, so the press waits for the rest of the screen to settle.
press_send() { agent-device press 'label="Send"' --settle "${DEVICE_ARGS[@]}" >"$MUXIFY_E2E_ROOT/press.out" 2>&1; }
wait_until 10 "a press on Send" press_send || fail "could not press Send: $(cat "$MUXIFY_E2E_ROOT/press.out")"
until_true 'said "$TEXT"' 10 || { shot say-fail; screen; fail "the Adapter got no say: $(cat "$REQUESTS" 2>/dev/null); the Pane got: $(cat "$OUT")"; }
until_true 'shows "$TEXT" && ! exists "id=\"chat-pending\""' 10 || { screen; fail "the Entry of the Say did not take the Pending Message's place"; }
# A row gives its text as its label and as its text, so one row of the Say shows as many times as one other Entry.
# Not as "entry 0": the list's content view, which holds every row, takes the label of its first row too.
[ "$(texts | grep -cxF -- "$TEXT")" = "$(texts | grep -cxF -- "entry 1")" ] || { screen; fail "the message shows more than once"; }
grep -qF -- "$TEXT" "$OUT" && fail "the text was pasted into the Pane: $(cat "$OUT")"
shot adapter-said
echo "ok: the Adapter got the Say, the Pane got no paste, and the Entry shows once"

echo "== 3  the Adapter cannot start"
echo "--die-after-hello 1" >"$MODE"
pkill -f -- "--state $STATE" || fail "no Adapter process to stop"
until_true 'exists "id=\"chat-adapter-failure\"" && shows "boom"' 30 || { screen; fail "the Chat View does not show the Adapter's failure"; }
# The reason shows twice: in place of the chat, and as the Composer's line where Send is off.
[ "$(texts | grep -cxF "The Adapter exited with status 1: boom")" -ge 2 ] || { screen; fail "the Composer does not give the reason"; }
agent-device fill 'id="composer-input"' "SUITE-HELD" "${DEVICE_ARGS[@]}" >/dev/null 2>&1 || fail "could not type into the Composer"
until_true 'exists "label=\"Send\" enabled=false"' 5 || { screen; fail "Send is on while the Adapter cannot run"; }
shows "entry 0" && { screen; fail "the chat still shows behind the failure"; }
shot adapter-failure
# The Host restarts the Adapter after a wait; "Restarting…" shows only during that wait.
if shows "Restarting…"; then echo "ok: the reason, Restarting…, and Send off"; else echo "ok: the reason and Send off (no restart waited at the snapshot)"; fi

echo "== 4  the Adapter starts again"
: >"$MODE"
until_true '! exists "id=\"chat-adapter-failure\"" && shows "entry 0"' 60 || { screen; fail "the chat did not come back"; }
until_true 'exists "label=\"Send\" enabled=true"' 5 || { screen; fail "Send stays off after the Adapter came back"; }
shot adapter-back
echo "ok: the chat came back"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
echo "PASS"
