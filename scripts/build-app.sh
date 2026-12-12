#!/bin/bash
#
# Builds the Debug app from this checkout, installs it on the simulator, and
# records the build, so that e2e/run.sh knows the app has this checkout's native
# code (e2e/native_build.py). Run it after a native change: modules/, patches/,
# app.json, or a dependency in package.json. A JavaScript change needs no build.
#
# Usage, from any folder:
#
#   scripts/ios-sim run iphone -- bash scripts/build-app.sh

set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
[ -n "${SIMULATOR_UDID:-}" ] || { echo "build-app.sh: no simulator; run it as: scripts/ios-sim run iphone -- bash scripts/build-app.sh"; exit 2; }
cd "$REPO"
# `expo run:ios` runs CocoaPods only when it makes ios/ itself, so a new
# module in modules/ would be missing from an ios/ folder that is already there.
if [ -d ios ]; then (cd ios && pod install); fi
pnpm exec expo run:ios --device "$SIMULATOR_UDID" --no-bundler
python3 -I e2e/native_build.py record "$SIMULATOR_UDID"
echo "build-app.sh: the app on $SIMULATOR_UDID is a build of $(git rev-parse --short HEAD)"
