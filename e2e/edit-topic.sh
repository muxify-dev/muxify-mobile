#!/bin/bash
# e2e: journey:topic-life
# e2e proves: `src/app/terminal.tsx` `src/app/topic-edit.tsx` `src/app/topic-form.tsx` `src/topics/topic-edit.ts` `src/topics/topic-detail.ts` `src/components/tag-choice.tsx` `src/hooks/use-config-tags.ts`
#
# Runs e2e/edit-topic.ad against a live Topic in a sandboxed Muxify on this
# Mac, the dev Host (see e2e/sandbox.sh): the Topic Screen attaches the Topic's
# Session and shows its title, and the Edit sheet changes the title, the Note
# and the Tags. Then it checks that the Mac has the values the phone saved.
# Last, Settle… in the Options menu Settles the Topic and keeps its Session,
# and the phone goes to the Host Screen: the Mac lists the Topic no more, and
# the Session runs with no Topic.
#
# The Topic starts with a Note, #work and #e2eold, a Tag that the Config does
# not define: the script gives it that Tag through a copy of the Config that
# defines it. It is pinned, so it is at the top of the Board tab.
#
# A cleared Note and a removed Tag go as the same writes: Jest proves what the
# sheet sends (src/topics/topic-edit.test.ts), and e2e/host-server.test.ts
# proves that a real muxify server takes a Note of null and new Tags.
#
#   bash e2e/edit-topic.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app
TITLE="e2e Edit Topic"
RENAMED="e2e Edited it's"
WITH_E2EOLD="$MUXIFY_E2E_ROOT/with-e2eold.yaml"

# Asserts on the Topic as the Mac has it. $1 is a Python expression of `topic`.
mac_has() {
  muxify topic show --topic "$id" --json | python3 -c '
import json, sys
topic = json.load(sys.stdin)["topic"]
assert eval(sys.argv[1]), topic
print("the Mac has", topic["title"], topic["note"], topic["tags"])
' "$1"
}

bash "$(dirname "$0")/topics-tab.sh" || exit 1

{ cat "$MUXIFY_CONFIG"; printf '    e2eold:\n      color: {light: red, dark: red}\n'; } >"$WITH_E2EOLD"

id=$(muxify topic new "$TITLE" --tag work --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
MUXIFY_CONFIG="$WITH_E2EOLD" muxify topic tag add e2eold --topic "$id" --json >/dev/null || exit 1
muxify topic note "e2e first note" --topic "$id" --json >/dev/null || exit 1
muxify topic pin --topic "$id" --json >/dev/null || exit 1

mkdir -p "$MUXIFY_E2E_ROOT/edit-topic"
muxify topic add-session "$MUXIFY_E2E_ROOT/edit-topic" --topic "$id" --json >/dev/null || exit 1

agent-device test ./e2e/edit-topic.ad ${MUXIFY_E2E_DEVICE:+--udid "$MUXIFY_E2E_DEVICE"} || exit 1
mac_has "topic['title'] == \"$RENAMED\" and topic['note'] == '-x e2e second note' and sorted(topic['tags']) == ['personal', 'work']" || exit 1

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
