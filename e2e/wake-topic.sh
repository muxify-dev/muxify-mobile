#!/bin/bash
# e2e: journey:topic-life
# e2e proves: `src/topics/wake-topic.ts` `src/hooks/use-host-entry.ts`
#
# Runs e2e/wake-topic.ad against a Dormant Topic in a sandboxed Muxify on this
# Mac, the dev Host (see e2e/sandbox.sh): a tap on its card offers Reopen and
# Start Fresh, and Reopen opens the Session it makes. Then it checks on the
# sandbox's tmux server that the Topic woke.
#
# Start Fresh, and Reopen and Start Fresh from the long-press menu of a card,
# send the same wake with another word or from another item: Jest proves it,
# in src/hooks/use-host-entry.test.tsx, src/topics/host-writes.test.ts,
# src/topics/card-menu.test.ts and src/components/host-screen-live.test.tsx.
#
# Reopen makes real Sessions, so this runs only through the sandbox, on its own
# tmux server. A Topic is Dormant when its Session is gone and it still
# remembers the Session, so the suite makes the Topic with a Session and then
# kills that Session.
#
#   bash e2e/wake-topic.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app

# Reopen and Start Fresh are Mac commands on the Host's tmux server. Make sure
# this one is the sandbox's before the suite stops any Session on it.
# /tmp is a link to /private/tmp, and tmux gives the resolved path.
case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

bash "$(dirname "$0")/topics-tab.sh" || exit 1

# One Dormant Topic: made with a Session at a folder of its own, pinned, and then
# left with no live Session.
dormant_topic() {
  local title=$1 folder="$MUXIFY_E2E_ROOT/$2" id
  mkdir -p "$folder"
  id=$(muxify topic new "$title" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
  muxify topic add-session "$folder" --topic "$id" --json >/dev/null || exit 1
  muxify topic pin --topic "$id" --json >/dev/null || exit 1
  tmux kill-session -t "=$2/${title// /-}" || exit 1
  echo "$id"
}

reopened=$(dormant_topic "e2e-wake-reopen" wakea) || exit 1

state=$(muxify topic show --topic "$reopened" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["topic"]["state"])')
[ "$state" = dormant ] || { echo "the Topic is $state before the suite, not dormant"; exit 1; }

agent-device test ./e2e/wake-topic.ad ${MUXIFY_E2E_DEVICE:+--udid "$MUXIFY_E2E_DEVICE"} || exit 1

muxify topic show --topic "$reopened" --json | python3 -c '
import json, sys
topic = json.load(sys.stdin)["topic"]
assert topic["state"] == "live", topic
print("the Mac has", topic["label"], "live with", [s["name"] for s in topic["sessions"]])
' || exit 1
tmux has-session -t "=wakea/e2e-wake-reopen" || { echo "tmux has no Session wakea/e2e-wake-reopen"; exit 1; }
echo "the sandbox's tmux server has the Session"
