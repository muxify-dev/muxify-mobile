#!/bin/bash
# Copy the Desktop package at [ref] or check the pinned copy with --check.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
desktop=${MUXIFY_DESKTOP_REPO:-https://github.com/muxify-dev/muxify.git}
source_path=Packages/MuxifyPanes
copy=$root/modules/pane-core/ios/core
pin=$copy.commit
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -C "$work" init -q
git -C "$work" remote add origin "$desktop"

fetch() {
  git -C "$work" fetch -q --depth 1 --filter=blob:none origin "$1" || return 1
  git -C "$work" rev-parse 'FETCH_HEAD^{commit}'
}

if [[ ${1:-} == --check ]]; then
  ref=$(cat "$pin")
  if ! [[ $ref =~ ^[0-9a-f]{40}$ ]]; then
    echo "Expected a full Desktop commit in $pin." >&2
    exit 1
  fi
else
  ref=${1:-master}
fi
commit=$(fetch "$ref")
git -C "$work" checkout -q "$commit" -- "$source_path"

if [[ ${1:-} == --check ]]; then
  if ! diff -qr "$work/$source_path" "$copy"; then
    echo "The copy differs from Desktop at $commit. Change the package in Desktop and run scripts/sync-pane-core.sh." >&2
    exit 1
  fi
  latest=$(fetch master)
  if [[ $(git -C "$work" ls-tree "$latest" "$source_path") != "$(git -C "$work" ls-tree "$commit" "$source_path")" ]]; then
    echo "::warning::Desktop master has a different MuxifyPanes package. Check the pin before you update it."
  fi
  echo "MuxifyPanes matches Desktop at $commit."
  exit 0
fi

mkdir -p "$(dirname "$copy")"
if [[ -e $copy ]]; then
  if [[ -n $(git -C "$root" status --porcelain --untracked-files=all -- "$copy" "$pin") ]]; then
    echo "The local copy has changes. Save them before you sync." >&2
    exit 1
  fi
  mv "$copy" "$work/previous"
fi
mv "$work/$source_path" "$copy"
echo "$commit" >"$pin"
echo "Copied MuxifyPanes from Desktop at $commit."
