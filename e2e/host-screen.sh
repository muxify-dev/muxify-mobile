# back_to_host for a suite that pushes the Terminal Screen or the Web View over
# the Host Screen. Sourced after e2e/wait.sh; the suite sets fail.
#
# The Host Screen stays in the tree under a screen pushed over it, until the
# push ends or for as long as the Terminal Screen is up. So "Host Options" in
# the tree does not show that the Host Screen is on top: each pushed screen's
# header title must be gone too.

host_on_top() {
  agent-device is exists 'label="Host Options"' >/dev/null 2>&1 || return 1
  agent-device is exists 'id="web-view-title"' >/dev/null 2>&1 && return 1
  agent-device is exists 'id="header-title"' >/dev/null 2>&1 && return 1
  return 0
}

back_to_host() {
  # A Back during a push or while the keyboard moves is lost.
  agent-device wait stable 500 8000 >/dev/null 2>&1
  for _ in 1 2; do
    host_on_top && return 0
    agent-device press 'id="BackButton"' >/dev/null 2>&1
    # A second press too soon lands on the Host Screen and goes on to Home.
    if wait_until 15 "the Host Screen on top" host_on_top; then
      # The next press on the Host Screen is lost while the pop still moves.
      agent-device wait stable 500 8000 >/dev/null 2>&1
      return 0
    fi
  done
  fail "Back did not reach the Host Screen"
}
