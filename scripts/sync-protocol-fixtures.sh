#!/bin/bash
#
# The desktop repository owns the Host Server's protocol fixtures: its tests
# record the frames, and this app's tests read a copy of them. The copy is in
# src/ssh/__fixtures__/host-server, at the desktop commit that
# src/ssh/__fixtures__/host-server.commit names, and nobody edits it here.
#
#   scripts/sync-protocol-fixtures.sh [<ref>]   copy the fixtures at <ref>
#                                               (default master), pin its commit
#   scripts/sync-protocol-fixtures.sh --check   fail when the copy differs from
#                                               the pinned commit; warn when the
#                                               desktop's master has newer ones
#
# MUXIFY_DESKTOP_REPO is the repository to read: a URL or a local clone.

set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
DESKTOP=${MUXIFY_DESKTOP_REPO:-https://github.com/muxify-dev/muxify.git}
SOURCE=Packages/MuxifyCore/Tests/MuxifyCoreTests/Fixtures/Protocol
FIXTURES=Packages/MuxifyCore/Tests/MuxifyCoreTests/Fixtures
CASES=(sort-key-cases.json tab-edit-cases.json)
COPY=$REPO/src/ssh/__fixtures__/host-server
CASES_COPY=$REPO/src/ssh/__fixtures__
PIN=$COPY.commit

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
git -C "$WORK" init -q
git -C "$WORK" remote add origin "$DESKTOP"

# The commit of a ref (a branch or a commit) of the desktop repository. Only
# its trees come down; checkout fetches just the blobs of the fixtures.
fetch() {
  git -C "$WORK" fetch -q --depth 1 --filter=blob:none origin "$1"
  git -C "$WORK" rev-parse FETCH_HEAD
}

# The trees and blobs of the fixtures at a commit, to compare two commits.
ids_at() {
  git -C "$WORK" rev-parse "$1:$SOURCE" "${CASES[@]/#/$1:$FIXTURES/}"
}

same_cases() {
  local file same=0
  for file in "${CASES[@]}"; do diff "$WORK/$FIXTURES/$file" "$CASES_COPY/$file" || same=1; done
  return $same
}

# The fixtures of a commit, in $WORK/$SOURCE.
fixtures_at() {
  git -C "$WORK" checkout -q "$1" -- "$SOURCE" "${CASES[@]/#/$FIXTURES/}"
}

if [ "${1:-}" = --check ]; then
  pinned=$(cat "$PIN")
  fetch "$pinned" >/dev/null
  fixtures_at "$pinned"
  if ! diff -r "$WORK/$SOURCE" "$COPY" || ! same_cases; then
    echo "The protocol fixtures differ from the desktop's commit $pinned. Do not edit them here: change them in the desktop repository, then run scripts/sync-protocol-fixtures.sh." >&2
    exit 1
  fi
  latest=$(fetch master)
  if [ "$(ids_at "$pinned")" != "$(ids_at "$latest")" ]; then
    message="The desktop's master has newer protocol fixtures than $pinned. Run scripts/sync-protocol-fixtures.sh and fix the tests they break."
    if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::warning::$message"; else echo "warning: $message" >&2; fi
  fi
  echo "The protocol fixtures are the desktop's at $pinned."
  exit 0
fi

commit=$(fetch "${1:-master}")
fixtures_at "$commit"
rm -rf -- "${COPY:?}"
cp -R "$WORK/$SOURCE" "$COPY"
for file in "${CASES[@]}"; do cp "$WORK/$FIXTURES/$file" "$CASES_COPY/$file"; done
echo "$commit" >"$PIN"
echo "Copied the protocol fixtures of the desktop's $commit. Run pnpm test."
