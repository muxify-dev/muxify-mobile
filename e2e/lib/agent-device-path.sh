# Puts this checkout's agent-device first on PATH, sourced by each script that drives the simulator.
#
# package.json holds agent-device at exactly 0.21.44, on purpose. From 0.21.45 on, `agent-device snapshot -i` can fold
# the keys of the iOS keyboard into one line ("Collapsed 39 iOS keyboard nodes"). The suites count those keys to see
# whether the keyboard is up, so with a newer version ls-round-trip fails at step 3 with "letter keys=0" while the
# keyboard is on the screen.
#
# To move to a newer version, first make the keyboard checks read `agent-device snapshot --json`, which still lists each
# key, and then run every suite.
PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)/node_modules/.bin:$PATH"
export PATH
