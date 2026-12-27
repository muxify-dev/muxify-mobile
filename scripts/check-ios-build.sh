#!/usr/bin/env bash
# Proves that HEAD compiles as an iOS app from a fresh checkout. ios/ is not in git, and an old one hides a break in
# app.json, the plugins or the pods, so this makes a new one in a worktree of its own, compiles all of it for the
# simulator, and deletes the worktree. It uses no simulator. CI and make local-check run it.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
command -v pod >/dev/null || { echo "check-ios-build.sh: CocoaPods is missing: brew install cocoapods" >&2; exit 1; }
work="$(mktemp -d "${TMPDIR:-/tmp}/muxify-ios-build.XXXXXX")"
cleanup() {
  cd "$root"
  git -C "$root" worktree remove --force "$work/checkout" || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 143' TERM

git worktree add --quiet --detach "$work/checkout" HEAD
cd "$work/checkout"
pnpm install --frozen-lockfile
pnpm exec expo prebuild -p ios --no-install
(cd ios && pod install)
xcodebuild -quiet -workspace ios/muxify.xcworkspace -scheme muxify -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/derived" \
  ARCHS=arm64 CODE_SIGNING_ALLOWED=NO build
