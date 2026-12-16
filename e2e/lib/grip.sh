# Runs the action in the Fan's 11 o'clock slot of the Grip, for a suite that
# needs an action ⋯ no longer has, such as a Split or the Keyboard (ADR 0070).
# Source it after e2e/wait.sh. The suite sets `fail`, and APP and DEVICE when
# they differ from dev.muxify.app and the booted simulator.
#
#   . "$(dirname "$0")/lib/grip.sh"
#   grip_slot_11_is split-right    # before the app opens
#   grip_slot_11                   # on the Terminal Screen
#
# agent-device draws straight lines only, so the slide goes from the Grip's
# lower right corner through the slot, 44.5 points from the Grip's centre at
# 132 degrees, and lifts just past it, where the Fan runs the lit slot. It is
# slow, so the finger stays in the Grip for the hold. e2e/quick-actions.sh
# slides along the same line.

# Puts the Grip action $1 in the 11 o'clock slot, in the settings the app reads at launch.
grip_slot_11_is() {
  python3 - "$(xcrun simctl get_app_container "${DEVICE:-booted}" "${APP:-dev.muxify.app}" data)/Documents/muxify-settings.json" "$1" <<'PY'
import json, os, sys
path = sys.argv[1]
settings = json.load(open(path)) if os.path.exists(path) else {}
settings["gripActions"] = [sys.argv[2], "go-to", "compose"]
json.dump(settings, open(path, "w"))
PY
}

# The centre of the Grip, as `x y`, or nothing when it is not on screen.
grip_centre() {
  agent-device snapshot --json "$@" 2>/dev/null | python3 -c "
import json, sys
for n in json.load(sys.stdin)['data']['nodes']:
    r = n.get('rect') or {}
    if n.get('label') == 'Grip actions' and r.get('width', 0) < 100:
        print(int(r['x'] + r['width'] / 2), int(r['y'] + r['height'] / 2)); break
"
}

# Slides through the 11 o'clock slot and lifts there. The arguments go to each agent-device call.
grip_slot_11() {
  local gx gy to
  read -r gx gy <<<"$(grip_centre "$@")"
  [ -n "${gx:-}" ] || fail "the Grip is not on the screen"
  to=$(python3 -c "
import math
a = math.radians(132)
sx, sy = $gx + 20, $gy + 20
px, py = $gx + 44.5 * math.cos(a), $gy - 44.5 * math.sin(a)
print(int(1.2 * (px - sx)), int(1.2 * (py - sy)))")
  agent-device gesture pan "$((gx + 20))" "$((gy + 20))" $to 1500 "$@" >/dev/null 2>&1
}

# Opens the Host Screen from a Terminal Screen with the Grip action Host
# Screen, which `grip_slot_11_is host-screen` put in the slot before the app
# opened. Back from a Terminal Screen goes to Home, so this is the way to the
# Host Screen while it is there. The arguments go to each agent-device call.
grip_host_screen() {
  grip_slot_11 "$@"
  agent-device wait 'label="Host Options"' 10000 "$@" >/dev/null 2>&1 || fail "the Grip's Host Screen did not open the Host Screen"
}
