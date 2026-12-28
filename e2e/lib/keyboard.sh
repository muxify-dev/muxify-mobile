# The wait between typing and the next press, sourced by a suite that has `snap` and $SNAPSHOT.
#
# iOS takes the keyboard down for 2 to 3 s after agent-device types. A press in that time aims at the button's place at
# the bottom of the screen, and lands on the keyboard that has come back.
keyboard_at() {
  snap && python3 -c 'import json, sys; print(next((n["rect"] for n in json.load(open(sys.argv[1]))["data"]["nodes"] if n.get("type") == "Keyboard"), ""))' "$SNAPSHOT"
}
# Holds when the keyboard is up and does not move.
keyboard_still() { local at; at=$(keyboard_at) && [ -n "$at" ] && [ "$(keyboard_at)" = "$at" ]; }
