#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=$1
include="$(dirname "$(node -p 'process.execPath')")/../include/node"
if [[ ! -f $include/node_api.h ]]; then include=/usr/include/node; fi
for target in PaneCore TmuxPanes; do
  swiftc -parse-as-library -whole-module-optimization -emit-object -emit-module \
    -module-name "$target" -package-name MuxifyPanes -I "$out" \
    -emit-module-path "$out/$target.swiftmodule" -o "$out/$target.o" ios/core/Sources/"$target"/*.swift
done
flags=()
if [[ $(uname) == Darwin ]]; then flags=(-Xlinker -undefined -Xlinker dynamic_lookup); fi
swiftc -emit-library -I "$out" -I tests -Xcc "-I$include" "${flags[@]}" \
  "$out/PaneCore.o" "$out/TmuxPanes.o" ios/SwitchStream.swift ios/SizeStream.swift ios/ControlStream.swift ios/KeyStream.swift ios/BindingStream.swift ios/LinkStream.swift ios/LaneBridge.swift tests/NodeParser.swift -o "$out/parser.node"
swiftc -I "$out" "$out/PaneCore.o" "$out/TmuxPanes.o" ios/ControlStream.swift ios/SurfaceStream.swift \
  tests/SurfaceStreamTests.swift -o "$out/check-surface"
"$out/check-surface"
swiftc -I "$out" "$out/PaneCore.o" "$out/TmuxPanes.o" ios/SwitchStream.swift \
  tests/SwitchStreamTests.swift -o "$out/check-switch"
"$out/check-switch"
