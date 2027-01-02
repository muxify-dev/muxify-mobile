#!/usr/bin/env bash
# Builds ios/CTinyASR.xcframework, TinyASR (Rust, Apache 2.0) as a static
# framework, from one pinned commit. Needs rustup, which fetches the targets.
# The podspec runs this at `pod install` when the xcframework is missing.
set -euo pipefail
cd "$(dirname "$0")"
COMMIT=c2e03f26442ab2e4b9e14c3919a85eede2f86d84
OUT=$PWD/ios/CTinyASR.xcframework
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export IPHONEOS_DEPLOYMENT_TARGET=16.4
command -v rustup >/dev/null || { echo "modules/voice-typing/build.sh needs Rust: https://rustup.rs" >&2; exit 1; }

git -C "$WORK" init -q source
git -C "$WORK/source" fetch -q --depth 1 https://github.com/dkaraush/tinyasr "$COMMIT"
git -C "$WORK/source" checkout -q FETCH_HEAD

# A generic simulator build in Release also builds x86_64.
TARGETS=(aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios)
rustup target add "${TARGETS[@]}"
# One call, so that cargo compiles the targets at the same time.
cargo build --manifest-path "$WORK/source/Cargo.toml" --release --features c-api "${TARGETS[@]/#/--target=}"

framework() { # name target...
  local dir=$WORK/$1/CTinyASR.framework libs=() target
  shift
  for target in "$@"; do libs+=("$WORK/source/target/$target/release/libtinyasr.a"); done
  mkdir -p "$dir/Headers" "$dir/Modules"
  lipo -create "${libs[@]}" -output "$dir/CTinyASR"
  cp "$WORK/source/include/tinyasr.h" "$WORK/source/include/tinylid.h" "$dir/Headers/"
  cp "$WORK/source/LICENSE" "$dir/LICENSE"
  printf 'framework module CTinyASR {\n  header "tinyasr.h"\n  header "tinylid.h"\n  export *\n}\n' > "$dir/Modules/module.modulemap"
  cat > "$dir/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>CTinyASR</string>
  <key>CFBundleIdentifier</key><string>dev.muxify.CTinyASR</string>
  <key>CFBundleName</key><string>CTinyASR</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>MinimumOSVersion</key><string>16.4</string>
</dict></plist>
PLIST
}
framework device aarch64-apple-ios
framework simulator aarch64-apple-ios-sim x86_64-apple-ios

rm -rf "$OUT"
xcodebuild -create-xcframework \
  -framework "$WORK/device/CTinyASR.framework" \
  -framework "$WORK/simulator/CTinyASR.framework" \
  -output "$OUT" >/dev/null
touch "$OUT" # the podspec compares this with build.sh
echo "built $OUT"
