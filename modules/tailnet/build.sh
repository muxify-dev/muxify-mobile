#!/usr/bin/env bash
# Builds ios/TailnetKit.xcframework (the Go tsnet node as a static framework)
# from go/. Needs Go >= 1.21: it fetches the Go that go.mod's go line names.
# The podspec runs this at `pod install` when the xcframework is missing.
set -euo pipefail
cd "$(dirname "$0")"
OUT=ios/TailnetKit.xcframework
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
unset GOROOT # a GOROOT from mise/brew pins an older std than go.mod wants
export GOTOOLCHAIN=auto CGO_ENABLED=1 GOOS=ios

slice() { # sdk goarch clang-target
  local sdk=$1 goarch=$2 target=$3 dir=$WORK/$1-$2/TailnetKit.framework sysroot
  sysroot=$(xcrun --sdk "$sdk" --show-sdk-path)
  mkdir -p "$dir/Headers" "$dir/Modules"
  (cd go && GOARCH="$goarch" CC="$(xcrun --sdk "$sdk" -f clang)" \
    CGO_CFLAGS="-isysroot $sysroot -target $target -O2" \
    CGO_LDFLAGS="-isysroot $sysroot -target $target" \
    go build -trimpath -ldflags='-s -w' -tags ts_omit_logtail \
      -buildmode=c-archive -o "$dir/TailnetKit" .)
  mv "$dir/TailnetKit.h" "$dir/Headers/TailnetKit.h"
  printf 'framework module TailnetKit {\n  umbrella header "TailnetKit.h"\n  export *\n}\n' > "$dir/Modules/module.modulemap"
  cat > "$dir/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>TailnetKit</string>
  <key>CFBundleIdentifier</key><string>dev.muxify.TailnetKit</string>
  <key>CFBundleName</key><string>TailnetKit</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>MinimumOSVersion</key><string>16.4</string>
</dict></plist>
PLIST
}

slice iphoneos arm64 arm64-apple-ios16.4
slice iphonesimulator arm64 arm64-apple-ios16.4-simulator
# A generic simulator build in Release also builds x86_64.
slice iphonesimulator amd64 x86_64-apple-ios16.4-simulator
SIM=$WORK/iphonesimulator-arm64/TailnetKit.framework
lipo -create "$SIM/TailnetKit" "$WORK/iphonesimulator-amd64/TailnetKit.framework/TailnetKit" -output "$SIM/TailnetKit.fat"
mv "$SIM/TailnetKit.fat" "$SIM/TailnetKit"
rm -rf "$OUT"
xcodebuild -create-xcframework \
  -framework "$WORK/iphoneos-arm64/TailnetKit.framework" \
  -framework "$SIM" \
  -output "$OUT" >/dev/null
touch "$OUT" # the podspec compares this with the sources
echo "built $OUT"
