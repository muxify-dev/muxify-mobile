# Puts this checkout's agent-device first on PATH, sourced by each script that drives the simulator.
#
# package.json holds agent-device at exactly 0.21.44, on purpose. From 0.21.45 on, `agent-device snapshot -i` can fold
# the keys of the iOS keyboard into one line ("Collapsed 39 iOS keyboard nodes"). The suites count those keys to see
# whether the keyboard is up, so with a newer version ls-round-trip fails at step 3 with "letter keys=0" while the
# keyboard is on the screen.
#
# patches/agent-device.patch changes what agent-device does after a failed read. It reads the screen through a fast
# reader in the simulator, and through XCTest when that fails. XCTest leaves out list rows and some controls. Two
# failures pass by themselves: a read about 2 s after a launch, before the app's accessibility server is up, and a read
# that takes too long on a busy Mac. After each of them, agent-device used XCTest until the app ended. With the patch,
# it uses XCTest for that one read.
#
# To move to a newer version, first make the keyboard checks read `agent-device snapshot --json`, which still lists each
# key, and then run every suite.
#
# A daemon does the work of each call. agent-device gives a call to any running daemon of its version, patched or not. So
# the checkouts with the same patch share one daemon, in a folder named after the patch.
MUXIFY_E2E_CHECKOUT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
PATH="$MUXIFY_E2E_CHECKOUT/node_modules/.bin:$PATH"
AGENT_DEVICE_STATE_DIR="$HOME/.agent-device/muxify-$(shasum "$MUXIFY_E2E_CHECKOUT/patches/agent-device.patch" | cut -c1-12)"
unset MUXIFY_E2E_CHECKOUT
export PATH AGENT_DEVICE_STATE_DIR
