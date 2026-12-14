#!/bin/bash
# Compiles the ChatList module's Row Contract with its tests and runs them on this Mac
# against the fixtures that the Jest test pins. The contract has no UIKit, so no simulator is needed.
set -euo pipefail
cd "$(dirname "$0")/../modules/chat-list"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
swiftc -o "$out/chat-list-tests" ios/ChatListContract.swift tests/main.swift
"$out/chat-list-tests" tests/fixtures
