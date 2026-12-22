# An Agent with its own Chat Adapter for a suite, sourced by e2e/chat-adapter.sh
# and e2e/slow-link.sh. The Adapter is e2e/lib/fake_adapter.py: it keeps 3 Entries, takes
# `say`, and logs each request that it gets to $REQUESTS. The suite sets
# MUXIFY_E2E_ROOT, REQUESTS (the log) and STATE (a folder that survives its restarts).
#
#   adapter_wrapper [MODE]      writes the wrapper that the Pane option names. The wrapper reads fake_adapter.py's
#                               extra arguments from the file MODE at each start (default: none).
#   adapter_pane_options PANE   makes PANE an Agent, `fakeagent`, with conversation fake-conversation-1 and that wrapper
#   said TEXT                   succeeds when the Adapter has logged a `say` of exactly TEXT

adapter_wrapper() {
  local here mode=${1:-/dev/null}
  here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  mkdir -p "$STATE"
  printf '#!/bin/sh\nexec python3 -I %q --state %q --log %q $(cat %q) "$@"\n' \
    "$here/fake_adapter.py" "$STATE" "$REQUESTS" "$mode" >"$MUXIFY_E2E_ROOT/adapter.sh"
}

adapter_pane_options() {
  tmux set -p -t "$1" @muxify_agent fakeagent
  tmux set -p -t "$1" @muxify_agent_status working
  tmux set -p -t "$1" @muxify_agent_conversation fake-conversation-1
  tmux set -p -t "$1" @muxify_agent_adapter "[\"sh\",\"$MUXIFY_E2E_ROOT/adapter.sh\"]"
}

said() {
  python3 - "$REQUESTS" "$1" <<'PY'
import json, os, sys
path, text = sys.argv[1:]
lines = open(path).read().splitlines() if os.path.exists(path) else []
sys.exit(0 if any(json.loads(line).get("say", {}).get("text") == text for line in lines) else 1)
PY
}
