#!/bin/bash
# e2e: journey:unread
# e2e proves: `src/tmux/session-switch.ts` `src/tmux/session-pick.ts` `src/tmux/attach-holder.ts` `src/components/pane-loading.tsx` `src/topics/unread-on-visit.ts` `src/topics/visit.ts` `src/components/topic-marks.tsx`
#
# Unread on visit, against a sandboxed Muxify on this Mac, the dev Host (see
# e2e/sandbox.sh). Two Topics, Ship and Dock, each have a Session with a done
# Agent that is Unread. Dock is Unread too.
#
# - Opening Ship's card shows its Session's Pane on the Terminal Screen, which
#   sends `mark_read` for the Pane: the Mac makes the Agent read, and back on
#   Home Ship's card has no mark. Dock's stays.
# - Picking Dock in the Title Sheet switches the Attach to Dock's Session,
#   which makes its Agent read the same way. Dock's own Unread stays: a visit
#   does not clear a Topic's Unread.
#
# That a tap on an Empty Topic's card reads it, Jest proves
# (src/hooks/use-host-entry.test.tsx), and the Host Server contract sends
# `mark_read` of a Topic to the real Host Server.
#
#   bash e2e/unread-on-visit.sh

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/host-screen.sh"

APP=dev.muxify.app
SNAPSHOT="$MUXIFY_E2E_ROOT/snapshot.json"

fail() { echo "FAIL: $*"; agent-device close >/dev/null 2>&1; exit 1; }

case "$(tmux display-message -p '#{socket_path}')" in
  "$(cd "$MUXIFY_E2E_ROOT" && pwd -P)"/*) ;;
  *) echo "tmux is not the sandbox's server"; exit 1 ;;
esac

# Writes the whole screen's tree to $SNAPSHOT: the marks of a card are not interactive. A snapshot taken while the
# screen moves can fail, so it tries again.
snap_once() {
  agent-device snapshot --json >"$SNAPSHOT" 2>/dev/null && python3 -c 'import json, sys; json.load(open(sys.argv[1]))["data"]' "$SNAPSHOT" 2>/dev/null
}
snap() { wait_until 10 "a snapshot of the screen" snap_once; }

# The mark the card of Topic $1 shows, by its symbol: "unread", "done", another mark, or "none".
card_mark() {
  snap || return 1
  python3 - "$SNAPSHOT" "$1" <<'PY'
import json, sys
nodes = json.load(open(sys.argv[1]))["data"]["nodes"]
card = next((n["rect"] for n in nodes if n.get("label") == "Topic " + sys.argv[2]), None)
if card is None:
    sys.exit(1)
inside = lambda r: card["y"] <= r["y"] + r["height"] / 2 <= card["y"] + card["height"]
marks = {"circle.fill": "unread", "checkmark.circle.fill": "done", "xmark.octagon.fill": "failed",
         "hand.raised.fill": "blocked", "arrow.triangle.2.circlepath": "working"}
print(next((marks[n["identifier"]] for n in nodes if n.get("identifier") in marks and inside(n["rect"])), "none"))
PY
}

# The Mac's mark of Topic $1, or none.
mac_mark() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["bench_line_board"]
cards = e["pinned"] + u["above"] + u["below"]
print(next((c.get("mark") or "none") for c in cards if c["kind"] == "topic" and c["topic"]["label"] == sys.argv[1]))' "$1"
}

# The Mac's Agent mark of the Session of Topic $1, or none.
agent_mark() {
  muxify environment show --json | python3 -c '
import json, sys
e = json.load(sys.stdin)
u = e["bench_line_board"]
cards = e["pinned"] + u["above"] + u["below"]
card = next(c for c in cards if c["kind"] == "topic" and c["topic"]["label"] == sys.argv[1])
print(next((s.get("mark") or "none") for s in e["sessions"] if s["id"] == card["sessions"][0]))' "$1"
}

card_mark_is() { [ "$(card_mark "$1")" = "$2" ]; }
cards_show() { card_mark_is Ship "$1" && card_mark_is Dock "$2"; }
mac_mark_is() { [ "$(mac_mark "$1")" = "$2" ]; }
agent_mark_is() { [ "$(agent_mark "$1")" = "$2" ]; }
seeded() { mac_mark_is Ship done && agent_mark_is Dock done && mac_mark_is Dock unread; }
# The Pane $1's shell has exec'd the fake Agent: its process runs claude.
runs_claude() { [[ "$(ps -o comm= -p "$(tmux display-message -p -t "$1" '#{pane_pid}')")" == */claude ]]; }

# The Board view of Home, and a Title Sheet with the Topics, as in e2e/topic-place.sh.
python3 - "$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-settings.json" <<'PY'
import json, sys
path = sys.argv[1]
settings = json.load(open(path))
settings.pop("hostScreenTabs", None)
settings.pop("homeTab", None)
records = json.load(open(path.replace("muxify-settings.json", "muxify-records.json")))
settings["chooserListPreferences"] = {host["id"]: ["windows", "topics"] for host in records["hosts"]}
json.dump(settings, open(path, "w"))
PY

# The Mac finds an Agent by its Pane's command, so the fake Agent is sleep under the name claude.
ln -s /bin/sleep "$MUXIFY_E2E_ROOT/claude"
for title in Ship Dock; do
  id=$(muxify topic new "$title" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["changed"]["topic_id"])') || exit 1
  mkdir -p "$MUXIFY_E2E_ROOT/$title"
  muxify topic add-session "$MUXIFY_E2E_ROOT/$title" --topic "$id" --json >/dev/null || exit 1
  pane=$(tmux list-panes -a -F '#{session_name} #{pane_id}' | awk -v t="$title" 'tolower($1) ~ "^" tolower(t) "/" { print $2 }')
  [ -n "$pane" ] || fail "no Pane in the Session of $title"
  tmux send-keys -t "$pane" "exec $MUXIFY_E2E_ROOT/claude 100000" Enter
  wait_until 10 "the fake Agent in the Pane of $title" runs_claude "$pane" || fail "the Pane of $title does not run claude"
  tmux set -p -t "$pane" @muxify_agent claude
  tmux set -p -t "$pane" @muxify_agent_status done
  # Make the Topic and its Agent Unread. Ship then clears only its Topic mark, so only its Agent stays Unread.
  muxify topic mark-unread --topic "$id" --json >/dev/null || exit 1
  [ "$title" = Dock ] || muxify topic mark-read --topic-only --topic "$id" --json >/dev/null || exit 1
done
# Right after the seed, the Mac can still read no marks: wait until it has them.
wait_until 10 "the seeded marks on the Mac" seeded \
  || fail "the Mac has Ship $(mac_mark Ship), Dock $(mac_mark Dock) with its Agent $(agent_mark Dock)"

agent-device open "$APP" --platform ios --relaunch >/dev/null 2>&1
agent-device wait 'label="Home view"' 25000 >/dev/null || fail "no Dev Host on Home"
agent-device wait 'label="Topic Ship"' 15000 >/dev/null || fail "no Topics on Home"
wait_until 30 "the cards' marks" cards_show done unread \
  || fail "the cards do not show the marks: Ship $(card_mark Ship), Dock $(card_mark Dock)"
echo "ok: Ship shows its done Agent, and Dock its Unread"

echo "== the Terminal Screen shows Ship's Pane"
agent-device press 'role=button label="Topic Ship"' >/dev/null 2>&1
agent-device wait 'id="topic-title"' 20000 >/dev/null 2>&1 || fail "Ship did not attach"
wait_until 10 "no mark of Ship on the Mac" mac_mark_is Ship none || fail "the Mac still has Ship $(mac_mark Ship)"
[ "$(agent_mark Dock)" = done ] || fail "the visit of Ship changed Dock's Agent to $(agent_mark Dock)"
back_to_home
wait_until 30 "no mark on Ship's card" card_mark_is Ship none || fail "Ship's card still shows $(card_mark Ship)"
[ "$(card_mark Dock)" = unread ] || fail "Dock's card shows $(card_mark Dock) with no visit"
echo "ok: Ship's Agent is read, and its card has no mark"

switch_drawn() {
  local logs newest
  logs="$(xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data)/Documents/muxify-logs"
  newest=$(ls -t "$logs"/*.jsonl 2>/dev/null | head -1)
  [ -n "$newest" ] || return 1
  awk '/Session switch picture dim/ {dim=1}
       /Session switch picture loading/ && dim {loading=1}
       /Session switch picture idle/ && loading {drawn=1}
       END {exit !drawn}' "$logs/$(basename "$newest" | cut -d. -f1)".*.jsonl
}

echo "== the Attach switches to Dock's Session"
agent-device press 'role=button label="Topic Ship"' >/dev/null 2>&1
agent-device wait 'id="topic-title"' 20000 >/dev/null 2>&1 || fail "Ship did not attach again"
# A press on the Header while the push still moves is lost.
agent-device wait stable 500 8000 >/dev/null 2>&1
opened=
for _ in 1 2 3; do
  agent-device press 'id="header-title"' >/dev/null 2>&1
  agent-device wait 'label="Close Choose"' 8000 >/dev/null 2>&1 && { opened=1; break; }
done
[ -n "$opened" ] || fail "the Title Sheet never opened"
# A press on a sheet or a list that still moves lands nowhere.
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'label="Topics"' >/dev/null 2>&1
agent-device wait 'label="Topic Dock"' 15000 >/dev/null 2>&1 || fail "the Title Sheet does not list Dock"
agent-device wait stable 500 8000 >/dev/null 2>&1
agent-device press 'role=button label="Topic Dock"' >/dev/null 2>&1
wait_until 10 "no mark of Dock's Agent on the Mac" agent_mark_is Dock none || fail "the Mac still has Dock's Agent $(agent_mark Dock)"
agent-device wait 'id="topic-title"' 20000 >/dev/null 2>&1 || fail "Dock did not attach"
wait_until 10 "the switch from dimmed Ship through loading to Dock" switch_drawn || fail "the switch did not show all three pictures"
[ "$(mac_mark Dock)" = unread ] || fail "the visit of Dock cleared its own Unread: the Mac has $(mac_mark Dock)"
back_to_home
wait_until 30 "Dock's card Unread" card_mark_is Dock unread || fail "Dock's card shows $(card_mark Dock), not its Unread"
echo "ok: Dock's Agent is read, and Dock stays Unread"

agent-device close >/dev/null 2>&1
echo "PASS"
