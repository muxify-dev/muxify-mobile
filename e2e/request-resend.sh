#!/bin/bash
# e2e: seam:host-server
# e2e proves: `src/ssh/host-connections.ts` `src/ssh/host-server.ts` `src/ssh/host-call.ts` `src/outbox/outbox.ts` `src/outbox/write-lane.ts` `src/outbox/say-lane.ts` `src/composer/handoff.ts` `src/topics/host-write-request.ts` `src/topics/host-writes.ts` `src/topics/request.ts` `src/topics/environment.ts` `src/app/new-topic.tsx`
#
# Checks that a New Topic whose answer is lost makes one Topic (ADR 0021), and that a Say whose answer is lost gives
# one message at the Agent (ADR 0098),
# against a sandboxed Muxify on this Mac, the dev Host (see e2e/sandbox.sh):
# e2e/request-resend.test.ts drives the app's Connections and Host Server link
# over real SSH. It needs no Simulator. That the New Topic sheet then goes on
# with no error, Jest proves in src/topics/new-topic-screen.test.tsx.
#
# The Host's `muxify server` here runs behind a proxy. On the first send of
# each Request id, the proxy lets the Host Server apply the write and then ends
# the channel in place of its `end`, so the answer of that send is lost. The
# link starts the Host Server again on the same Connection, and the phone sends
# the same Request to it. A second send of the id, and every request with no
# id, such as a read, goes through. If each send were lost, the second would
# get no answer either, and the app would be right to say that the Topic may
# be on the Host. A Say has no Host Write: the same proxy loses the first answer of its Request id, and the Agent here
# has the Chat Adapter e2e/lib/fake_adapter.py, which logs each `say`, so the log shows one message.
#
#   bash e2e/request-resend.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/adapter.sh"

ROOT=$MUXIFY_E2E_ROOT
CALLS="$ROOT/request-calls"

mkdir -p "$ROOT/sent" "$ROOT/Adapter" "$ROOT/adapter-state"
: >"$CALLS"
REQUESTS="$ROOT/adapter-requests.log"
STATE="$ROOT/adapter-state"
adapter_wrapper
ln -s /bin/sleep "$ROOT/fakeagent"
topic=$(muxify topic new Adapter --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
muxify topic add-session "$ROOT/Adapter" --topic "$topic" --json >/dev/null || exit 1
PANE=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk '$1 ~ /^[Aa]dapter\// { print $2; exit }')
[ -n "$PANE" ] || { echo "no Pane in the Session of Adapter"; exit 1; }
tmux send-keys -t "$PANE" "exec $ROOT/fakeagent 100000" Enter
wait_until 10 "the Pane to run fakeagent" eval "tmux display-message -p -t $PANE '#{pane_current_command}' | grep -Eq '^(fakeagent|sleep)\$'" || exit 1
adapter_pane_options "$PANE"
# The sandbox's stub stays the way to the real CLI for every other command.
mv "$ROOT/bin/muxify" "$ROOT/bin/muxify-sandbox"
cat >"$ROOT/request-proxy.py" <<'PY'
import json, os, subprocess, sys, threading

root, real = sys.argv[1], sys.argv[2]
server = subprocess.Popen([real, "server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=sys.stderr)
# Frame ids of first sends, whose `end` the phone must not get.
lost = set()
lock = threading.Lock()

def from_phone():
    for line in sys.stdin.buffer:
        try:
            frame = json.loads(line)
        except ValueError:
            frame = None
        body = (frame or {}).get("request", {}) if isinstance(frame, dict) else {}
        environment = body.get("environment")
        said = body.get("say")
        # A Host Write names its Request id in its one case, a Say in its own field.
        request = environment.get("request") if isinstance(environment, dict) else said.get("request") if isinstance(said, dict) else None
        if request:
            command = next(iter(environment.get("command", {})), "?") if isinstance(environment, dict) else "say"
            with open(os.path.join(root, "request-calls"), "a") as calls:
                calls.write(f"{request} {command}\n")
            marker = os.path.join(root, "sent", request)
            if not os.path.exists(marker):
                open(marker, "w").close()
                with lock:
                    lost.add(frame["id"])
        server.stdin.write(line)
        server.stdin.flush()
    server.stdin.close()

threading.Thread(target=from_phone, daemon=True).start()
for line in server.stdout:
    try:
        frame = json.loads(line)
    except ValueError:
        frame = None
    with lock:
        drop = isinstance(frame, dict) and frame.get("kind") == "end" and frame.get("id") in lost
    if drop:
        # The Host applied the write. Its answer is lost with the channel.
        server.kill()
        sys.stderr.write("request-proxy: lost the answer of a first send\n")
        sys.stderr.flush()
        os._exit(1)
    sys.stdout.buffer.write(line)
    sys.stdout.buffer.flush()
sys.exit(server.wait())
PY
cat >"$ROOT/bin/muxify" <<EOF
#!/bin/sh
if [ "\$1" = server ] && [ ! -f "$ROOT/no-host-server" ]; then
  exec python3 "$ROOT/request-proxy.py" "$ROOT" "$ROOT/bin/muxify-sandbox"
fi
exec "$ROOT/bin/muxify-sandbox" "\$@"
EOF
chmod +x "$ROOT/bin/muxify"

# The sandbox's sshd takes the keys of your account, which the app has and
# this script does not. So the jest check gets an sshd of its own, with the
# sandbox's environment and a key that lives in the sandbox.
ssh-keygen -q -t ed25519 -N '' -f "$ROOT/client_key" || exit 1
# Added, not copied over: the file may hold MUXIFY_E2E_AUTHORIZED_KEY, which the app logs in with.
cat "$ROOT/client_key.pub" >>"$ROOT/authorized_keys"
chmod 600 "$ROOT/authorized_keys"
SSH_PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
sed -e "s/^Port .*/Port $SSH_PORT/" -e "s|^PidFile .*|PidFile $ROOT/sshd-jest.pid|" "$ROOT/sshd_config" >"$ROOT/sshd_jest_config"
printf 'AuthorizedKeysFile %s\nStrictModes no\n' "$ROOT/authorized_keys" >>"$ROOT/sshd_jest_config"
/usr/sbin/sshd -f "$ROOT/sshd_jest_config" -E "$ROOT/sshd-jest.log" || { cat "$ROOT/sshd-jest.log"; exit 1; }
trap '[ -f "$ROOT/sshd-jest.pid" ] && kill "$(cat "$ROOT/sshd-jest.pid")" 2>/dev/null' EXIT
wait_until 5 "the jest sshd on port $SSH_PORT" nc -z 127.0.0.1 "$SSH_PORT" || exit 1

MUXIFY_E2E_PANE=$PANE MUXIFY_E2E_SSH_PORT=$SSH_PORT pnpm exec jest --testPathIgnorePatterns /node_modules/ --runTestsByPath e2e/request-resend.test.ts

