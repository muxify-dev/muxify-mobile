#!/bin/bash
# Compare the same title and Pane after a simulated or a real disconnect.
check_stages() {
  evidence=${MUXIFY_E2E_EVIDENCE:-$MUXIFY_E2E_ROOT/host-problem.failure}
  SHOTS=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
  mkdir -p "$SHOTS" || exit 1
  capture() {
    ad snapshot --json >"$SHOTS/$1.json" || fail "no screen tree for $1"
    xcrun simctl io "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:?}}" screenshot "$SHOTS/$1.png" || fail "no picture for $1"
  }
  ad wait stable 500 8000 >/dev/null || fail "the Terminal did not settle"
  capture connected
  "$@"
  ad is exists 'id="header-doing"' >/dev/null 2>&1 && fail "an idle Session reports a loss before the Grace Time"
  ad wait 'id="header-doing" label="Reconnecting"' 15000 >/dev/null || fail "no Reconnecting in the title"
  capture reconnecting
  ad wait 'id="header-doing" label="Host not answering"' 16000 >/dev/null || fail "no second stage"
  capture unanswered
  ad wait 'id="header-doing" label="No answer · Try now"' 55000 >/dev/null || fail "no Try now"
  capture try
  ad is exists 'id="notice-wait"' >/dev/null 2>&1 && fail "the read covers the surface"
  ad is exists 'id="notice-blocker"' >/dev/null 2>&1 && fail "a message covers the surface"
  cat "$(dirname "$0")/lib/Screen.swift" "$(dirname "$0")/host-problem/appearance.swift" | swift - "$SHOTS" || fail "title or Surface mismatch"
}
