#!/bin/bash
# e2e: focus:voice-typing
# e2e proves: `src/voice/*` `modules/voice-typing/*` `src/composer/composer-panel.tsx` `modules/composer-input/*` `src/components/key-row.tsx`
#
# Voice typing in the docked Composer, against a sandboxed Muxify on this Mac
# (see e2e/sandbox.sh). It needs a Host CLI with the `conversation` capability:
#
#   MUXIFY_E2E_MUXIFY=<desktop worktree>/build/host-cli/muxify-darwin-arm64 \
#     ios-sim run iphone -- bash e2e/voice-typing.sh
#
# The Mac's `say` makes the speech, and the Debug app hears that file in place of
# the microphone (Microphone.swift). The recognizer and its files are the real
# ones: the first run on a simulator downloads 107 MB through the app.
#
#   1  the microphone stays in its place while the round button changes
#   2  speech comes into the field after the text that is there, with ✓ in the place of the microphone
#   3  Russian speech comes as Russian, and "Heard as" writes the same recording again in another language
#   4  Spanish with an accent shows Spanish words, and the text on the screen stays after ✓
#   5  ✕ throws a recording away and keeps the earlier text
#   6  silence says "I heard nothing." and keeps the earlier text
#   7  the microphone in the Key Row opens the Composer over the terminal and listens

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/transcript.sh"
. "$HERE/wait.sh"

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
DEVICE_ARGS=()
[ -z "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-}}" ] || DEVICE_ARGS=(--udid "${MUXIFY_E2E_DEVICE:-$SIMULATOR_UDID}")
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"
DOCUMENTS="$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents"
SPEECH="$DOCUMENTS/muxify-voice-test.wav"
evidence=${MUXIFY_E2E_EVIDENCE:-$MUXIFY_E2E_ROOT/voice-typing.failure}
SHOTS=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
trap 'rm -f "$SPEECH"' EXIT

fail() { echo "FAIL: $*"; agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1; exit 1; }

# A file moves into the folder only when it arrived whole, and the line goes after the last one.
downloaded() {
  [ "$(ls "$DOCUMENTS/../Library/Application Support/VoiceTyping" 2>/dev/null | wc -l)" -eq 5 ] || return 1
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$SNAPSHOT" 2>/dev/null && ! grep -q "Downloading voice typing" "$SNAPSHOT"
}
show() { agent-device wait "$1" "${2:-15000}" "${DEVICE_ARGS[@]}" >/dev/null 2>&1; }
press() {
  local output
  output=$(agent-device press "$@" "${DEVICE_ARGS[@]}" 2>&1) || fail "could not press $1: $output"
}
# node <label or identifier> <frame|text>: one value of one element, on a new snapshot.
node() {
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$SNAPSHOT" 2>/dev/null && python3 -I - "$SNAPSHOT" "$1" "$2" <<'PY'
import json, sys
path, name, what = sys.argv[1:]
for node in json.load(open(path))["data"]["nodes"]:
    if name in (node.get("label"), node.get("identifier")):
        if what == "frame":
            r = node["rect"]
            print(*(round(r[k]) for k in ("x", "y", "width", "height")))
        else:
            print(node.get("value") or node.get("text") or "")
        sys.exit(0)
sys.exit(1)
PY
}
# Starts a recording. agent-device takes the keyboard down and up again when it types, and the Composer goes with it:
# a press at the old place lands on a key.
keyboard_up() { node space frame >/dev/null && [ "$(node "Voice typing" frame)" = "$(node "Voice typing" frame)" ]; }
dictate() {
  wait_until 15 "the keyboard to stand still" keyboard_up || fail "the keyboard did not come back"
  press 'label="Voice typing"'
}
draft() { node composer-input text; }
draft_is() { [ "$(draft)" = "$1" ]; }
draft_matches() { draft | grep -qi -- "$1"; }
# finish <language>: ✓, and the text that was on the screen stays, in the language that it had.
finish() {
  local seen kept
  seen=$(draft)
  press 'label="Done"'
  show "label=\"Heard as $1\"" 10000 || fail "no Heard as $1 after the recording"
  kept=$(draft)
  [ $(($(wc -w <<<"$kept") * 10)) -ge $(($(wc -w <<<"$seen") * 8)) ] || fail "✓ made '$seen' into '$kept'"
}

python3 -I - "$DOCUMENTS/muxify-settings.json" <<'PY'
import json, sys
settings = json.load(open(sys.argv[1]))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
settings["openInChatView"] = True
json.dump(settings, open(sys.argv[1], "w"))
PY
say -v Samantha -o "$SPEECH" --data-format=LEI16@16000 "Please run all the tests again, and then tell me which of them failed." || fail "say made no speech"
xcrun simctl privacy "$DEVICE" grant microphone "$APP" || fail "could not grant the microphone"

seed_ship || fail "could not seed Ship"
agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
agent-device open "$APP" --platform ios "${DEVICE_ARGS[@]}" --relaunch >/dev/null 2>&1
show 'label="Topic Ship"' 25000 || fail "no Topic Ship on Home"
press 'role=button label="Topic Ship"'
show 'id="composer-input"' 20000 || fail "Ship has no docked Composer"

echo "== 1  the microphone stays in its place while the round button changes"
show 'label="Voice typing"' || fail "no microphone in an empty field"
empty=$(node "Voice typing" frame) || fail "no frame of the microphone"
press 'id="composer-input"'
show 'label="space"' 10000 || fail "no keyboard after a tap on the Composer"
agent-device type "Hello." "${DEVICE_ARGS[@]}" >/dev/null 2>&1
wait_until 10 "the typed text" draft_is "Hello." || fail "the field did not take the text"
typed=$(node "Voice typing" frame) || fail "no microphone beside the text"
# The keyboard moves the whole Composer up, so only the sideways place counts.
[ "$(cut -d' ' -f1,3 <<<"$empty")" = "$(cut -d' ' -f1,3 <<<"$typed")" ] || fail "the microphone moved from $empty to $typed"
send_before=$(node Send frame | cut -d' ' -f1,3)

echo "== 2  speech comes into the field after the text that is there"
dictate
if show 'label="Download"' 3000; then
  press 'label="Download"'
  show 'label="Voice typing"' || fail "no microphone while the files download"
  wait_until 240 "the download to end" downloaded || fail "the download did not end"
  dictate
fi
show 'label="Done"' 10000 || fail "no ✓ while it listens"
show 'label="Cancel recording"' 3000 || fail "no ✕ while it listens"
done_x=$(node Done frame | cut -d' ' -f1,3) send_x=$(node Send frame | cut -d' ' -f1,3)
python3 -I - $typed $done_x $send_x $send_before <<'PY' || fail "✓ is not in the place of the microphone, or Send moved: $typed / $done_x / $send_x / $send_before"
import sys
mic_x, _, mic_w, _, done_x, done_w, *send = map(int, sys.argv[1:])
sys.exit(not (abs(mic_x + mic_w / 2 - done_x - done_w / 2) <= 1 and send[:2] == send[2:]))
PY
wait_until 20 "the words while it listens" draft_matches '^Hello\. .*failed' || fail "the words did not come: $(draft)"
mkdir -p "$SHOTS" && xcrun simctl io "$DEVICE" screenshot "$SHOTS/listening.png" >/dev/null 2>&1
finish English
heard=$(draft)
grep -qi '^Hello\. please run all the tests again' <<<"$heard" || fail "the field holds: $heard"

echo "== 3  Russian speech comes as Russian, and Heard as writes it again in another language"
say -v Milena -o "$SPEECH" --data-format=LEI16@16000 "Запусти все тесты ещё раз и скажи мне, какие из них упали." || fail "say made no Russian speech"
dictate
wait_until 20 "the Russian words" draft_matches 'скажи мне' || fail "the words did not come: $(draft)"
finish Russian
russian=$(draft)
press 'label="Heard as Spanish"'
wait_until 15 "another text" eval '! draft_is "$russian"' || fail "the text stayed: $russian"
draft_matches 'скажи мне' && fail "the Russian words stayed: $(draft)"
grep -q "^$heard ." <<<"$(draft)" || fail "the earlier text went, or nothing came after it: $(draft)"

echo "== 4  Spanish with an accent shows Spanish words, and the text on the screen stays after ✓"
# An Italian voice reads Spanish. By the sound alone this is English.
say -v Alice -o "$SPEECH" --data-format=LEI16@16000 "Por favor, ejecuta las pruebas otra vez y después dime cuáles fallaron y por qué." || fail "say made no accented speech"
dictate
wait_until 20 "the Spanish words" draft_matches 'ejecuta las pruebas' || fail "the words did not come: $(draft)"
finish Spanish
draft_matches 'ejecuta las pruebas' || fail "the Spanish words went: $(draft)"

echo "== 5  ✕ throws the recording away and keeps the earlier text"
before=$(draft)
dictate
wait_until 20 "the words while it listens" eval '! draft_is "$before"' || fail "no words in the second recording"
press 'label="Cancel recording"'
wait_until 10 "the earlier text" draft_is "$before" || fail "the field holds: $(draft)"

echo "== 6  silence says so and keeps the earlier text"
python3 -I - "$SPEECH" <<'PY'
import sys, wave
with wave.open(sys.argv[1], "wb") as out:
    out.setparams((1, 2, 16000, 0, "NONE", ""))
    out.writeframes(bytes(32000))
PY
dictate
show 'label="Done"' 10000 || fail "no ✓ while it listens"
press 'label="Done"'
show 'label="I heard nothing."' 10000 || fail "silence did not say that it heard nothing"
draft_is "$before" || fail "the field holds: $(draft)"

echo "== 7  the microphone in the Key Row opens the Composer over the terminal and listens"
press 'role=button label="Terminal View"' --settle
show 'role="text-view" editable=true' || fail "no Terminal View"
agent-device is exists 'id="composer-input"' "${DEVICE_ARGS[@]}" >/dev/null 2>&1 && fail "the Composer was open before the tap"
press 'label="Voice typing"'
show 'id="composer-input"' 10000 || fail "the Composer did not open"
show 'label="Done"' 10000 || fail "the Composer does not listen"
press 'label="Cancel recording"'
wait_until 10 "the earlier text" draft_is "$before" || fail "the field holds: $(draft)"

agent-device close "${DEVICE_ARGS[@]}" >/dev/null 2>&1
echo "PASS: voice typing writes into the Draft, corrects its language, and goes away with ✕."
