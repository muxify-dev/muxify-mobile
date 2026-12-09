# The open of a Session moves the keyboard by itself, and a suite waits for it.
#
#   . "$HERE/wait.sh"               # for now_ms and wait_until
#   . "$HERE/lib/open-settled.sh"
#   OPENED=$(now_ms)                 # just before `agent-device open`
#   wait_until 10 "the open to settle" open_settled "$OPENED"
#
# In a run the sandbox fixes GameController's answer to "no keyboard" (ADR
# 0065), and the app's Log says so at launch. Then the open moves the keyboard
# only by its Keyboard Intent: the Attach settles the Intent when the feed of
# the active Pane answers, and the software keyboard comes up for `up` and
# stays down for `down`. The open is settled when the Log has that settle and
# the software keyboard is where it says.
#
# A seam:ios-keyboard suite keeps GameController's own answer. The simulator
# always reports a keyboard (ADR 0043, amendment of 28 Nov 2026), so on each
# Attach iOS shows the full software keyboard, that keyboard proves the report
# stale, and the keyboard goes down again. That open is settled when the Log
# says the physical keyboard is gone, and the software keyboard after it too.
#
# A suite that opens a Session from Home calls attach_session
# (e2e/lib/attach.sh), which waits for this.

# Holds when the app's Log, from $1 (ms since the epoch) on, says that the open
# has settled, by the rule above. Needs DEVICE and APP.
open_settled() {
  python3 - "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-logs" "$1" <<'PY2'
import json, pathlib, re, sys
since = int(sys.argv[2])
fixed = disproved = False
intent = None   # the Intent the open settled on, after `since`
shown = None    # whether the last software keyboard frame after `since` is on screen
for file in sorted(pathlib.Path(sys.argv[1]).glob("*.jsonl")):
    for line in file.read_text().splitlines():
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if record.get("kind") != "entry":
            continue
        tag, text = record.get("tag"), record.get("text", "")
        # The last launch's first check says which answer this app has.
        if tag == "keyboard" and text.startswith("GameController first check"):
            fixed = "(fixed by the e2e sandbox)" in text
        if record.get("at", 0) < since:
            continue
        settle = re.fullmatch(r"keyboard intent (up|down), settled by the open", text)
        if tag == "attach" and settle:
            intent = settle.group(1)
        elif tag == "keyboard" and text == "physical keyboard disconnected":
            disproved = True
        elif tag == "keyboard" and "software " in text:
            shown = "software none" not in text
if fixed:
    sys.exit(0 if intent == "down" and not shown or intent == "up" and shown else 1)
sys.exit(0 if disproved and shown is False else 1)
PY2
}
