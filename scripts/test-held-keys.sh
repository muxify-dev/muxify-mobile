#!/bin/bash
# Compiles the KeyCommands module's buffer for the first hardware key with its tests
# and runs them on this Mac. The buffer has no UIKit, so no simulator is needed.
set -euo pipefail
cd "$(dirname "$0")/../modules/key-commands"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
swiftc -o "$out/held-keys-tests" ios/HeldKeys.swift tests/main.swift
"$out/held-keys-tests"
