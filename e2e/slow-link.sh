#!/bin/bash
# e2e: journey:slow-link
# e2e proves: `src/app/terminal.tsx` `src/domain/inline-notice.ts` `src/components/placeholder-pane.tsx` `src/hooks/use-terminal-actions.ts` `src/domain/pending-action.ts` `src/tmux/make-hold.ts` `src/components/making-layer.tsx` `src/tmux/attach.ts` `src/outbox/verb-lane.ts` `src/outbox/say-lane.ts` `src/composer/*` `src/tmux/attach-context.tsx` `e2e/lib/adapter.sh` `e2e/slow-relay.py` `e2e/slow-launch.sh`
#
# What the screen does on a slowed link, against a sandboxed Muxify on this Mac
# (e2e/sandbox.sh), with e2e/slow-relay.py holding each chunk between the app
# and the Host. Each behaviour of the bad-connection brief that is about a slow
# link adds its cases here.
#
# 1  A message sent from the Chat View of an Agent with a Chat Adapter: the input
#    empties at Send, the bubble holds the text (not the input), and the Adapter
#    gets one Say (D4, D5, R8).
# 2  Split right three times from the Grip: each tap shows its own Placeholder
#    Pane at once, before tmux has made the first Pane. A key typed meanwhile shows
#    dimmed in the newest Placeholder. When tmux has answered all three, the
#    Placeholders and the header's "Splitting the Pane" are gone, and the key
#    went to the new Pane and not the old one (D1). The Placeholder is in the
#    place of the new Pane: the Window with Zoom on, the right half with it off.
#    After a swipe back from the Placeholder, a key goes to the old Pane, and that
#    Pane stays in front when tmux makes the new one.
# 3  New Window from Options: a Placeholder Window shows at once, and goes when
#    tmux has made the Window.
#
# The Surface renders with Metal, so what it holds is never in the accessibility
# tree. The Placeholders are views, so they are. The keys go in on the software
# keyboard, as e2e/split-focus.sh has them. The Split runs from the Grip, with
# Split right in the Fan's 11 o'clock slot.
#
#   MUXIFY_E2E_DEVICE=<simulator UDID> bash e2e/slow-link.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/slow-launch.sh"
. "$(dirname "$0")/lib/attach.sh"
. "$(dirname "$0")/lib/adapter.sh"
. "$(dirname "$0")/lib/grip.sh"
ROOT=$MUXIFY_E2E_ROOT
trap '[ -n "$RELAY" ] && kill $RELAY 2>/dev/null' EXIT

APP=dev.muxify.app
DEVICE=${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}
# The Session is a Topic's: the header offers the Chat View only for a Pane of a Topic.
mkdir -p "$ROOT/SlowChat"
TOPIC=$(muxify topic new SlowChat --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])')
muxify topic add-session "$ROOT/SlowChat" --topic "$TOPIC" --json >/dev/null
SESSION=$(tmux list-sessions -F '#{session_name}' | grep -i '^slowchat' | head -1)
[ -n "$SESSION" ] || { echo "FAIL: no Session for the Topic"; exit 1; }
WINDOW=$(tmux list-windows -t "$SESSION" -F '#{window_id}' | head -1)
KEY=q
device=()
[ -z "${MUXIFY_E2E_DEVICE:-}" ] || device=(--udid "$MUXIFY_E2E_DEVICE")
# Each chunk takes 2 s in each direction, so tmux answers a verb about 4 s after it is sent, and the three
# splits are sent one after another. A round trip over 5 s starves the Connection's keepalive, and the link breaks.
export MUXIFY_E2E_SLOW_EACH_SECONDS=2

on_host() { sh -c "$*" 2>/dev/null; }
fail() { echo "FAIL: $1"; agent-device close >/dev/null 2>&1; exit 1; }

panes_in_window() { on_host "tmux list-panes -t '$WINDOW' | wc -l" | tr -d ' '; }
windows_in_session() { on_host "tmux list-windows -t '$SESSION' | wc -l" | tr -d ' '; }
pane_text() { on_host "tmux capture-pane -p -t '$1'"; }

# How many views on screen have the label $1. A key of the keyboard is not one: its label is a letter too.
shown() {
  agent-device snapshot --json 2>/dev/null | LABEL="$1" python3 -c "
import json, os, sys
print(sum(1 for n in json.load(sys.stdin)['data']['nodes'] if os.environ['LABEL'] in (n.get('label'), n.get('identifier')) and n['type'] not in ('Key', 'Button')))"
}
# Some node outside the Composer's input has the label $1, and the input has not.
held_outside_input() {
  agent-device snapshot --json 2>/dev/null | TEXT="$1" python3 -c "
import json, os, sys
nodes = json.load(sys.stdin)['data']['nodes']
has = lambda n: os.environ['TEXT'] in ((n.get('label') or '') + (n.get('value') or ''))
sys.exit(0 if any(has(n) for n in nodes if n.get('identifier') != 'composer-input') and not any(has(n) for n in nodes if n.get('identifier') == 'composer-input') else 1)"
}
shown_is() { [ "$(shown "$1")" = "$2" ]; }
# At least as many Placeholder Panes on screen as the $1 taps less the Panes that tmux has made since the first.
at_least_placeholders() {
  [ "$(shown placeholder-pane)" -ge $(( $1 - ($(panes_in_window) - 1) )) ]
}
# Some view on screen has a label that starts with $1.
shown_starting() {
  agent-device snapshot --json 2>/dev/null | PREFIX="$1" python3 -c "
import json, os, sys
sys.exit(0 if any((n.get('label') or '').startswith(os.environ['PREFIX']) for n in json.load(sys.stdin)['data']['nodes']) else 1)"
}

frame_of() {
  agent-device snapshot --json 2>/dev/null | LABEL="$1" python3 -c "
import json, os, sys
for n in json.load(sys.stdin)['data']['nodes']:
    if n['type'] in ('Key', 'Button') and (n.get('label') or '').lower() == os.environ['LABEL'].lower():
        r = n['rect']
        print(round(r['x']), round(r['y']), round(r['width']), round(r['height']))
        break
"
}
press_at() {
  local x y w h
  read -r x y w h <<<"$(frame_of "$1")"
  [ -n "${x:-}" ] || fail "no $1 on screen"
  agent-device press "$((x + w / 2))" "$((y + h / 2))" >/dev/null 2>&1
}
# The centre of the key or button $1, as `x y`.
key_centre() {
  local x y w h
  read -r x y w h <<<"$(frame_of "$1")"
  [ -z "${x:-}" ] || echo "$((x + w / 2)) $((y + h / 2))"
}
# Some text view on screen, not a key, says $1.
shown_starting_text() { [ "$(shown "$1")" -ge 1 ]; }
# The Placeholder Pane is in the $1 (whole or right) of the part of the Window in sight.
placeholder_fills() {
  agent-device snapshot --json 2>/dev/null | PLACE="$1" python3 -c "
import json, os, sys
rects = {}
for n in json.load(sys.stdin)['data']['nodes']:
    if n.get('identifier') in ('placeholder-pane', 'surface-area'): rects.setdefault(n['identifier'], n['rect'])
if len(rects) < 2: sys.exit('no Placeholder Pane or no Surface area')
new, area = rects['placeholder-pane'], rects['surface-area']
left = area['x'] + (area['width'] / 2 if os.environ['PLACE'] == 'right' else 0)
near = lambda a, b: abs(a - b) <= 2
ok = near(new['x'], left) and near(new['x'] + new['width'], area['x'] + area['width']) and near(new['y'], area['y'])
sys.exit(None if ok else f'the Placeholder Pane is at {new}, and the area is {area}')"
}
# The app knows of $1 (one or more) Panes: it has a Layout map only for more than one. On a slow link that is later than tmux.
app_has_panes() {
  agent-device snapshot --json 2>/dev/null | PANES="$1" python3 -c "
import json, os, sys
has = any(n.get('identifier') == 'layout-map' for n in json.load(sys.stdin)['data']['nodes'])
sys.exit(0 if has == (os.environ['PANES'] == 'more') else 1)"
}
exists_label() { agent-device is exists "label=\"$1\"" >/dev/null 2>&1; }
keyboard_up() { [ -n "$(frame_of return)" ]; }

echo "0/4  a Session with one Window and one Pane, on a link that holds each chunk, the keyboard up"
grip_slot_11_is split-right
on_host "tmux kill-window -a -t '$WINDOW' 2>/dev/null; tmux kill-pane -a -t '$WINDOW' 2>/dev/null; true"
OLD=$(on_host "tmux display-message -p -t '$WINDOW' '#{pane_id}'")
agent-device close >/dev/null 2>&1
xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1
DATA=$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents
slow_link
attach_session "$SESSION" "${device[@]}"
for _ in 1 2 3; do
  keyboard_up && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 5 "the keyboard to rise" keyboard_up 2>/dev/null && break
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"
# A chunk waits 1 s here, and 2 s for the Splits: a Chat View on a Host Server link that follows a conversation carries more
# frames, and the keepalive of the link dies when each round trip takes 4 s.
slow_each 1

echo "1/4  a Chat message over the slow link: the input empties at Send, the bubble holds the text, the Adapter gets one Say"
REQUESTS="$ROOT/adapter-requests.log"
STATE="$ROOT/adapter-state"
# The Pane that the phone shows is an Agent with the Chat Adapter, and the Chat View opens for it.
CHAT_PANE=$(on_host "tmux display-message -p -t '$SESSION' '#{pane_id}'")
adapter_wrapper
# The Host takes a Pane for an Agent's when the program in it is that Agent's (as in e2e/chat-adapter.sh).
[ -e "$ROOT/fakeagent" ] || ln -s /bin/sleep "$ROOT/fakeagent"
on_host "tmux send-keys -t '$CHAT_PANE' '$ROOT/fakeagent 100000' Enter"
wait_until 10 "the Pane to run fakeagent" bash -c "tmux display-message -p -t '$CHAT_PANE' '#{pane_current_command}' | grep -Eq '^(fakeagent|sleep)\$'" || fail "the Pane does not run fakeagent"
on_host "tmux set -p -t '$CHAT_PANE' @muxify_agent fakeagent; tmux set -p -t '$CHAT_PANE' @muxify_agent_status working; tmux set -p -t '$CHAT_PANE' @muxify_agent_conversation fake-conversation-1; tmux set -p -t '$CHAT_PANE' @muxify_agent_adapter '[\"sh\",\"$ROOT/adapter.sh\"]'"
# The Host's snapshot says the Pane is an Agent now, and the header offers the Chat View.
wait_until 40 "the Chat View button" exists_label "Chat View" || fail "the header offers no Chat View for the Agent Pane"
agent-device press 'label="Chat View"' >/dev/null 2>&1
agent-device wait 'id="chat-view"' 30000 >/dev/null 2>&1 || fail "the Pane has no Chat View"
TEXT="SLOW-SAY $$"
agent-device fill 'id="composer-input"' "$TEXT" >/dev/null 2>&1 || fail "could not type into the Composer"
# The fill hides the keyboard and raises it again. A press before it is back goes to the place of Send without the keyboard.
wait_until 10 "the keyboard to come back" keyboard_up || fail "the keyboard did not come back after the text"
press_send() { agent-device press 'label="Send"' --settle >"$ROOT/press.out" 2>&1; }
wait_until 10 "a press on Send" press_send || fail "could not press Send: $(cat "$ROOT/press.out")"
# The bubble (and then the Transcript's row) holds the text, and the input does not. A row is several nodes in the tree, so
# the count of nodes says nothing: the input is the node with the id composer-input.
wait_until 3 "the bubble with the text" held_outside_input "$TEXT" || fail "the bubble does not hold the text, or the input still does: $(shown "$TEXT") nodes have it"
wait_until 60 "the Say at the Adapter" said "$TEXT" || fail "the Adapter got no Say: $(cat "$REQUESTS" 2>/dev/null)"
[ "$(grep -cF -- "$TEXT" "$REQUESTS")" = 1 ] || fail "the Adapter got the Say more than once: $(cat "$REQUESTS")"
echo "     the input was empty, the bubble held the text, and the Adapter got one Say"

# The Pane is a shell again, and the phone goes back to the Terminal View for the Splits.
on_host "tmux send-keys -t '$CHAT_PANE' C-c"
on_host "tmux set -p -u -t '$CHAT_PANE' @muxify_agent; tmux set -p -u -t '$CHAT_PANE' @muxify_agent_conversation; tmux set -p -u -t '$CHAT_PANE' @muxify_agent_adapter; tmux set -p -u -t '$CHAT_PANE' @muxify_agent_status"
# Case 2 looks for the typed key in the old Pane's text. The command line of case 1 has the sandbox's path, a random
# string that can have that letter in it, so the screen and the history of the Pane start clean.
wait_until 10 "the Pane's screen without fakeagent" bash -c "tmux send-keys -t '$CHAT_PANE' C-l; tmux clear-history -t '$CHAT_PANE'; ! tmux capture-pane -p -t '$CHAT_PANE' | grep -q fakeagent" || fail "the old Pane still shows the fakeagent command"
# Case 2 starts on a Connection of its own, as case 1 did: the one that case 1 used still has the Chat View's cancelled
# subscriptions in flight, and at 2 s each way their frames starve its keepalive, which breaks the link.
fast_each
agent-device close >/dev/null 2>&1
xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1
attach_session "$SESSION" "${device[@]}"
wait_until 40 "the Terminal View for the shell" bash -c "agent-device is exists 'id=\"surface-area\"' >/dev/null 2>&1" || fail "the Pane did not go back to the Terminal View"
for _ in 1 2 3; do
  keyboard_up && break
  agent-device press 'label="Keyboard"' >/dev/null 2>&1
  wait_until 5 "the keyboard to rise" keyboard_up 2>/dev/null && break
done
keyboard_up || fail "the Keyboard button did not raise the keyboard"

slow_each
echo "2/4  Split taps show a Placeholder Pane at once each, and a typed key shows dimmed in its Placeholder"
read -r KEY_X KEY_Y <<<"$(key_centre "$KEY")"
[ -n "${KEY_X:-}" ] || fail "no $KEY key on the keyboard"
grip_slot_11 "${device[@]}"
# The Placeholder comes in the frame of the tap: tmux, a round trip away, has made no Pane yet.
wait_until 3 "a Placeholder Pane" shown_is "placeholder-pane" 1 || fail "tap 1: no Placeholder Pane on screen"
placeholder_fills whole || fail "tap 1: with Zoom on, the Placeholder Pane does not fill the Window"
[ "$(panes_in_window)" = 1 ] || fail "tap 1: tmux already made a Pane, so the Placeholder was not there at once"
wait_until 3 "the header's Splitting the Pane" shown_starting "Splitting the Pane" || fail "the header does not say Splitting the Pane"
for tap in 2 3; do
  grip_slot_11 "${device[@]}"
  # Every tap tmux has not answered has its Placeholder: the taps, less the Panes tmux made.
  wait_until 3 "a Placeholder for each unanswered tap" at_least_placeholders "$tap" || fail "tap $tap: fewer Placeholder Panes than taps that tmux has not answered"
done
# The key goes into the newest tap's hold, which lasts until tmux has made two Panes before it.
agent-device press "$KEY_X" "$KEY_Y" >/dev/null 2>&1
wait_until 3 "the key dimmed in the Placeholder" shown_starting_text "$KEY" || fail "the typed key $KEY does not show in a Placeholder"
[ "$(panes_in_window)" -lt 4 ] || fail "tmux had made every Pane before the key showed, so it did not wait in a Placeholder"
[ "$(pane_text "$OLD" | grep -c "$KEY")" = 0 ] || fail "the typed key reached the old Pane"
echo "     a Placeholder for each tap, and the key dimmed in the newest; tmux has $(panes_in_window) Pane(s)"

wait_until 120 "four Panes in tmux" bash -c "[ \"\$(tmux list-panes -t '$WINDOW' | wc -l | tr -d ' ')\" = 4 ]" || fail "tmux has $(panes_in_window) Panes, not 4"
wait_until 20 "no Placeholder Pane" shown_is "placeholder-pane" 0 || fail "a Placeholder stays after tmux made its Pane"
if shown_starting "Splitting the Pane"; then
  # absence: the header's words after the last Pane is there; the old build kept them about 60 s
  sleep 2
  shown_starting "Splitting the Pane" && fail "the header still says Splitting the Pane after tmux made every Pane"
fi
wait_until 20 "the key in the newest Pane" bash -c "tmux list-panes -t '$WINDOW' -F '#{pane_id}' | grep -v '^$OLD\$' | while read p; do tmux capture-pane -p -t \$p; done | grep -q '$KEY'" \
  || fail "the key typed meanwhile reached none of the new Panes"
[ "$(pane_text "$OLD" | grep -c "$KEY")" = 0 ] || fail "the key typed meanwhile reached the old Pane"
echo "     the Placeholders and the header's words went, and the key is in a new Pane"

# Back to the old Pane while the new one loads: the keys are the old Pane's, and it stays when tmux makes the new one.
on_host "tmux kill-pane -a -t '$WINDOW'; tmux send-keys -t '$WINDOW' C-u C-l; tmux clear-history -t '$WINDOW'"
wait_until 20 "one Pane" bash -c "[ \"\$(tmux list-panes -t '$WINDOW' | wc -l | tr -d ' ')\" = 1 ]" || fail "go back: the other Panes stay"
wait_until 20 "one Pane in the app" app_has_panes one || fail "go back: the app still shows the other Panes"
OLD=$(on_host "tmux display-message -p -t '$WINDOW' '#{pane_id}'")
[ "$(pane_text "$OLD" | grep -c "$KEY")" = 0 ] || fail "go back: the old Pane has the key already, so this proves nothing"
agent-device wait stable 500 "$(attach_ms 8)" >/dev/null 2>&1
grip_slot_11 "${device[@]}"
agent-device gesture pan 100 300 240 0 200 >/dev/null 2>&1
[ "$(panes_in_window)" = 1 ] || fail "go back: tmux made the Pane before the swipe ended, so this proves nothing"
agent-device press "$KEY_X" "$KEY_Y" >/dev/null 2>&1
wait_until 60 "two Panes in tmux" bash -c "[ \"\$(tmux list-panes -t '$WINDOW' | wc -l | tr -d ' ')\" = 2 ]" || fail "go back: tmux has $(panes_in_window) Panes, not 2"
wait_until 20 "the key in the old Pane" bash -c "tmux capture-pane -p -t '$OLD' | grep -q '$KEY'" || fail "go back: the key did not reach the old Pane"
wait_until 20 "the old Pane active and zoomed" bash -c "[ \"\$(tmux display-message -p -t '$WINDOW' '#{pane_id} #{window_zoomed_flag}')\" = '$OLD 1' ]" \
  || fail "go back: the Window is at $(on_host "tmux display-message -p -t '$WINDOW' '#{pane_id} #{window_zoomed_flag}'"), not $OLD 1"
wait_until 20 "no Placeholder Pane" shown_is "placeholder-pane" 0 || fail "go back: the Placeholder stays"
echo "     after a swipe back the old Pane took the key and stayed in front"

# Zoom off: the new Pane loads in the right half, where tmux puts it.
wait_until 20 "two Panes in the app" app_has_panes more || fail "the app does not show the second Pane"
on_host "tmux kill-pane -a -t '$WINDOW'"
wait_until 20 "one Pane" bash -c "[ \"\$(tmux list-panes -t '$WINDOW' | wc -l | tr -d ' ')\" = 1 ]" || fail "the other Panes stay"
wait_until 20 "one Pane in the app" app_has_panes one || fail "the app still shows the other Panes"
agent-device press 'label="Options"' >/dev/null 2>&1 || fail "no Options menu"
agent-device wait 'role=button label="Unzoom Pane"' 8000 >/dev/null || fail "no Unzoom Pane in Options"
agent-device press 'role=button label="Unzoom Pane"' >/dev/null 2>&1
agent-device wait stable 500 "$(attach_ms 8)" >/dev/null 2>&1
grip_slot_11 "${device[@]}"
wait_until 3 "a Placeholder Pane with Zoom off" shown_is "placeholder-pane" 1 || fail "Zoom off: no Placeholder Pane on screen"
placeholder_fills right || fail "Zoom off: the Placeholder Pane is not in the right half"
wait_until 60 "no Placeholder Pane" shown_is "placeholder-pane" 0 || fail "Zoom off: the Placeholder stays"
[ "$(panes_in_window)" = 2 ] || fail "Zoom off: tmux has $(panes_in_window) Panes, not 2"
echo "     the Placeholder fills the Window with Zoom on, and the right half with Zoom off"

echo "3/4  New Window shows a Placeholder Window at once"
agent-device press 'label="Options"' >/dev/null 2>&1 || fail "no Options menu"
agent-device wait 'role=button label="New Window"' 8000 >/dev/null || fail "no New Window in Options"
WINDOWS=$(windows_in_session)
agent-device press 'role=button label="New Window"' >/dev/null 2>&1
wait_until 3 "a Placeholder Window" shown_is "placeholder-pane" 1 || fail "no Placeholder Window on screen"
[ "$(windows_in_session)" = "$WINDOWS" ] || fail "tmux already made the Window, so the Placeholder was not there at once"
wait_until 60 "the new Window in tmux" bash -c "[ \"\$(tmux list-windows -t '$SESSION' | wc -l | tr -d ' ')\" -gt $WINDOWS ]" || fail "tmux made no Window"
wait_until 20 "no Placeholder Window" shown_is "placeholder-pane" 0 || fail "the Placeholder Window stays after tmux made the Window"
echo "     the Placeholder Window came at once and went when tmux made the Window"

fast_each
agent-device close >/dev/null 2>&1
echo "PASS"
