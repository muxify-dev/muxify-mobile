#!/bin/bash
# Compiles the ChatList module's Row Contract and place rules with their tests and runs them on this Mac
# against the fixtures that the Jest test pins. Neither has UIKit, so no simulator is needed.
set -euo pipefail
cd "$(dirname "$0")/../modules/chat-list"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
swiftc -o "$out/chat-list-tests" ios/ChatListContract.swift ios/ChatListPlace.swift tests/place.swift tests/main.swift
"$out/chat-list-tests" tests/fixtures
