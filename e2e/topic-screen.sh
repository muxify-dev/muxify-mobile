#!/bin/bash
# e2e: journey:topic-life
#
# Runs e2e/topic-screen.ad against two Topics in a sandboxed Muxify on this
# Mac, the dev Host (see e2e/sandbox.sh): a live one, with a Note, a Tag and
# one Session, and an Empty one. Both are pinned, so they are at the top of the
# Board tab. The sandbox starts the Host Screen on Sessions, so the app's
# settings get the Board tab for the run.
#
#   bash e2e/topic-screen.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

APP=dev.muxify.app
DIR="$MUXIFY_E2E_ROOT/muxify-e2e-topic-screen"

topic_new() {
  muxify topic new "$@" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])'
}

bash "$(dirname "$0")/topics-tab.sh" || exit 1

mkdir -p "$DIR"
live=$(topic_new "e2e Topic Screen live" --tag work) || exit 1
muxify topic add-session "$DIR" --topic "$live" --json >/dev/null || exit 1
muxify topic note "Seeded by e2e" --topic "$live" --json >/dev/null || exit 1
empty=$(topic_new "e2e Topic Screen empty") || exit 1
muxify topic pin --topic "$empty" --json >/dev/null || exit 1
muxify topic pin --topic "$live" --json >/dev/null || exit 1

agent-device test ./e2e/topic-screen.ad ${MUXIFY_E2E_DEVICE:+--udid "$MUXIFY_E2E_DEVICE"}
