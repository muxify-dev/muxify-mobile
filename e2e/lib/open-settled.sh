# The open of a Session moves the keyboard once, by itself, on the simulator.
#
#   . "$HERE/wait.sh"               # for now_ms and wait_until
#   . "$HERE/lib/open-settled.sh"
#   OPENED=$(now_ms)                 # just before `agent-device open`
#   wait_until 10 "the open to settle" open_settled "$OPENED"
#
# The simulator always reports a GameController keyboard (ADR 0043, amendment
# of 28 Nov 2026). So on each Attach the view on screen takes the keys as for a
# physical keyboard, iOS shows the full software keyboard, that keyboard proves
# the report stale, and the keyboard goes down again. For about a second the
# Composer or the Surface moves up and back. A press or a drag in that second
# lands where the control was, and is lost. An Attach that keeps the keyboard
# down is settled when the app's Log says so: the physical keyboard is gone,
# and the software keyboard after it is gone too. A suite that opens a Session
# from Home calls attach_session (e2e/lib/attach.sh), which waits for this.

# Holds when the app's Log, from $1 (ms since the epoch) on, says that the
# stale keyboard report was disproved and that the last software keyboard went
# down. Needs DEVICE and APP.
open_settled() {
  python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-logs" "$1" <<'PY'
import json, pathlib, sys
disproved, down = False, False
for file in sorted(pathlib.Path(sys.argv[1]).glob("*.jsonl")):
    for line in file.read_text().splitlines():
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if record.get("kind") != "entry" or record.get("tag") != "keyboard" or record.get("at", 0) < int(sys.argv[2]):
            continue
        text = record.get("text", "")
        if text == "physical keyboard disconnected":
            disproved = True
        elif "software " in text:
            down = "software none" in text
sys.exit(0 if disproved and down else 1)
PY
}
