#!/bin/bash
# e2e: journey:topic-life
# e2e proves: `src/components/sheet-write.tsx` `src/domain/save-button.ts` `src/hooks/use-sheet-write.ts` `src/app/terminal.tsx` `src/app/topic-edit.tsx` `src/app/topic-form.tsx` `src/topics/topic-edit.ts` `src/topics/topic-detail.ts`
#
# Runs e2e/edit-topic.ad against a live Topic in a sandboxed Muxify on this
# Mac, the dev Host (see e2e/sandbox.sh): the Topic Screen attaches the Topic's
# Session and shows its title, and the Edit sheet changes the title, the Note
# and the Note. Then it checks that the Mac has the values the phone saved.
# Last, Settle… in the Options menu Settles the Topic and keeps its Session,
# and the phone goes Home: the Mac lists the Topic no more, and
# the Session runs with no Topic.
#
# The Topic starts with a Note. It is pinned, so it is at the top of the Board
# tab.
#
# A cleared Note goes as the same write: Jest proves what the sheet sends
# (src/topics/topic-edit.test.ts), and e2e/host-server.test.ts proves that a
# real muxify server takes a Note of null.
#
#   bash e2e/edit-topic.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app
TITLE="e2e Edit Topic"
RENAMED="e2e Edited it's"

# Asserts on the Topic as the Mac has it. $1 is a Python expression of `topic`.
mac_has() {
  muxify topic show --topic "$id" --json | python3 -c '
import json, sys
topic = json.load(sys.stdin)["topic"]
assert eval(sys.argv[1]), topic
print("the Mac has", topic["title"], topic["note"])
' "$1"
}

bash "$(dirname "$0")/topics-tab.sh" || exit 1

id=$(muxify topic new "$TITLE" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
muxify topic note "e2e first note" --topic "$id" --json >/dev/null || exit 1
muxify topic pin --topic "$id" --json >/dev/null || exit 1

mkdir -p "$MUXIFY_E2E_ROOT/edit-topic"
muxify topic add-session "$MUXIFY_E2E_ROOT/edit-topic" --topic "$id" --json >/dev/null || exit 1

agent-device test ./e2e/edit-topic.ad ${MUXIFY_E2E_DEVICE:+--udid "$MUXIFY_E2E_DEVICE"} || exit 1
mac_has "topic['title'] == \"$RENAMED\" and topic['note'] == '-x e2e second note'" || exit 1

bash ./e2e/lib/save-edit.sh "$RENAMED" || exit 1
mac_has "topic['title'] == \"$RENAMED\" and topic['note'] == 'FT'" || exit 1

agent-device test ./e2e/settle-from-options.ad ${MUXIFY_E2E_DEVICE:+--udid "$MUXIFY_E2E_DEVICE"} || exit 1
muxify topic list --json | python3 -c '
import json, sys
ids = [topic["id"] for topic in json.load(sys.stdin)["topics"]]
assert sys.argv[1] not in ids, ids
print("the Mac lists the Topic no more")
' "$id" || exit 1
tmux list-sessions -F '#{session_name} #{@muxify_topic_id}' | python3 -c '
import sys
rows = [line.split(" ", 1) for line in sys.stdin.read().splitlines()]
kept = [name for name, topic in rows if name.startswith("edit-topic") and not topic.strip()]
assert kept, rows
print("the Session runs with no Topic:", kept)
' || exit 1
