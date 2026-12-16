# back_to_home for a suite that pushes the Terminal Screen or the Web View over
# Home, host_from_terminal for a suite about the Host Screen, and open_go_to
# for a suite that opens Go to. Sourced after e2e/wait.sh; the suite sets fail.
#
# Back from a Terminal Screen or a Web View lands on Home (ensureParents in
# src/app/terminal.tsx). The Host Screen opens from a Terminal Screen with the
# Grip action Host Screen, over Home, until the Host Screen is gone. A suite
# that calls host_from_terminal runs `grip_slot_11_is host-screen` before the
# app opens. back_to_home presses Back until Home is on top.
#
# The Host Screen stays in the tree under a screen pushed over it, until the
# push ends or for as long as the Terminal Screen is up. So "Host Options" in
# the tree does not show that the Host Screen is on top: each pushed screen's
# header title must be gone too.

. "$(dirname "${BASH_SOURCE[0]}")/lib/grip.sh"

host_on_top() {
  agent-device is exists 'label="Host Options"' >/dev/null 2>&1 || return 1
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && return 1
  agent-device is exists 'id="header-title"' >/dev/null 2>&1 && return 1
  return 0
}

# Home is on top: its view control shows (the Host's section can be scrolled
# out of the tree), and no Host Screen, Terminal Screen or Web View is over it.
home_on_top() {
  agent-device is exists 'label="Home view"' >/dev/null 2>&1 || return 1
  agent-device is exists 'label="Host Options"' >/dev/null 2>&1 && return 1
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && return 1
  agent-device is exists 'id="header-title"' >/dev/null 2>&1 && return 1
  return 0
}

back_to_home() {
  # A Back during a push or a pop, or while the keyboard moves, is lost.
  for _ in 1 2 3 4; do
    agent-device wait stable 500 8000 >/dev/null 2>&1
    home_on_top && return 0
    agent-device press 'id="BackButton"' >/dev/null 2>&1
  done
  agent-device wait stable 500 8000 >/dev/null 2>&1
  home_on_top && return 0
  fail "Back did not reach Home"
}

# From a Terminal Screen to the Host Screen, with the Grip's Host Screen. The arguments go to each agent-device call.
host_from_terminal() {
  # A slide while the Terminal Screen still moves in is lost.
  agent-device wait stable 500 8000 "$@" >/dev/null 2>&1
  grip_host_screen "$@"
  wait_until 15 "the Host Screen on top" host_on_top || fail "the Grip's Host Screen did not put the Host Screen on top"
  # The next press on the Host Screen is lost while the push still moves.
  agent-device wait stable 500 8000 "$@" >/dev/null 2>&1
}

# The Go to field is a search field at all times, so only its keys show that a
# tap took. The simulator's AX snapshot marks the field [focused]. The XCTest
# snapshot, which agent-device uses when the AX snapshot is off, does not mark
# an empty field, so there the Go to list with the software keyboard's space
# key counts too: the sandbox keeps the software keyboard on the screen.
go_to_has_keys() {
  local tree
  tree=$(agent-device snapshot -i 2>/dev/null) || return 1
  grep -q 'search.*\[focused\]' <<<"$tree" && return 0
  grep -q '"go-to-list"' <<<"$tree" && grep -q '\[key\] "space"' <<<"$tree"
}

# A tap on Go to gives it the keys. A tap during a push or a pop can be lost,
# so the screen stands still first, and a lost tap is tapped again.
open_go_to() {  # $1 = when, for the failure message
  agent-device wait stable 500 8000 >/dev/null 2>&1
  for _ in 1 2 3; do
    agent-device press 'label="Go to"' >/dev/null 2>&1
    if wait_until 3 "Go to to have the keys" go_to_has_keys 2>/dev/null; then
      # The bar with close rides on the keyboard, which is still going up when the field has the keys: a press
      # read from the screen now lands where close was, not where it stops.
      agent-device wait stable 500 8000 >/dev/null 2>&1
      return 0
    fi
  done
  fail "a tap on Go to did not give it the keys${1:+ ($1)}"
}
