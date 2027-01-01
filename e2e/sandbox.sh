#!/bin/bash
#
# Runs a command against a throwaway Muxify on this Mac, the dev Host, so that
# an e2e suite never touches the Topics, the config or the tmux server you work
# in.
#
#   bash e2e/sandbox.sh <command> [args...]
#
# A suite script runs itself through this with one line at its top:
#
#   [ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"
#
# Two paths reach the dev Host, and both land in the same sandbox:
#
# - The command itself, for seeding and checking: it gets MUXIFY_CONFIG,
#   XDG_STATE_HOME, TMUX_TMPDIR and MUXIFY_RUNTIME_DIR pointing into the
#   sandbox, without TMUX and TMUX_PANE, which would send tmux to your server.
#   MUXIFY_RUNTIME_DIR holds the sockets of the Approvals that hooks wait on,
#   so the Muxify app you work in never sees a suite's Approval.
# - The app, over SSH: a private sshd on a free port sets the same variables
#   with SetEnv. The app's saved Dev Host is pointed at that port for the run,
#   with no Fingerprint, no Recent Sessions, no Last Place and no Places,
#   because the sandbox is a Host the app has never seen. Home (and the Host
#   Screen) start on the Sessions view, where Session 0 is. A suite about Topic
#   cards takes homeTab and hostScreenTabs out of the settings, which gives the
#   Board view (e2e/topics-tab.sh).
#   The run starts from the default settings, whatever the simulator's file
#   holds, and the file is put back at the end.
#   The sshd takes the keys in your ~/.ssh/authorized_keys, and the app's
#   Dev Host Identity, whose public key e2e/lib/app-identity.sh reads from
#   .env.local: the Identity logs in as you for the run. With
#   MUXIFY_E2E_AUTHORIZED_KEY, the path of a public key, it takes that key in
#   place of the Identity's.
#
# The app's `muxify` over SSH is a stub, first on the sshd's PATH and on the
# command's. It gives every command to the real CLI except `browser`, which would talk to the
# Muxify app you work in: it fails as the CLI does on a tmux server that
# Muxify does not show. Each `browser` call is a line of
# $MUXIFY_E2E_ROOT/browser-calls, for a suite to read. While
# $MUXIFY_E2E_ROOT/no-host-server exists, `server` fails as on a CLI that has
# no Host Server, so a Connection opened after that shows Sessions only.
#
# A Window's Browser Tabs are the ones desktop Muxify stores in the Window's
# tmux options, @muxify_tabs and @muxify_active_tab, which the real
# `muxify server` answers `browser_tabs` from. A suite stores them with
#
#   stored-tabs <window> <active tab's index> <url>...
#
# which is also first on the command's PATH. `stored-tabs <window>` with no
# Tabs removes them, as for a Window whose Browser has none.
#
# The real CLI is the Host CLI that `(cd ../muxify-shell && make host-cli)`
# builds, whose Host Server offers every capability the app uses. Set
# MUXIFY_HOST_CLI_DIR to its build/host-cli folder when the desktop repo is
# elsewhere. The sandbox does not start on a build older than the desktop
# commit that the app's tests are written against, or on no build
# (e2e/host_cli.py): an old Host Server fails suites far from the cause. Nor
# does it start on a build older than the cli-latest one, which the app would
# install on each Connection and start its Host Server again mid-suite.
#
# The sshd sets CLAUDE_CONFIG_DIR to a folder of the sandbox, so that the Host
# Server looks for Claude Code Transcripts there and never in your ~/.claude.
# It sets CODEX_HOME to the .codex folder of the sandbox's HOME for the same
# reason: the Host Server takes its home from the account, not from HOME, so
# without it the Host reads your ~/.codex/sessions.
# The sshd also sets XDG_CONFIG_HOME to an empty folder, so that your login
# shell's own config does not put another `muxify` ahead of the stub on the
# app's PATH. Its PATH has tmux's folder after the stub's, and LC_CTYPE is
# UTF-8, which a tmux client needs.
#
# MUXIFY_CONFIG, not XDG_CONFIG_HOME: ~/.zshenv sets XDG_CONFIG_HOME, and the
# app's commands run through `$SHELL -c`, which reads it. The sshd's HOME is an
# empty folder of the sandbox, so that the app's commands read no ~/.zshenv,
# which can put ~/.local/bin and your `muxify` ahead of the stub, and so that
# the app's Host CLI install writes the sandbox's ~/.local/bin, not yours.
#
# MUXIFY_RUNTIME_DIR is made by the CLI itself: the Approvals stay off in a
# folder that other users can open, so the sandbox does not make it.
#
# The sandbox starts as a fresh Host: an empty Config and a tmux server with no tmux.conf and one Session, 0, running a bash whose
# prompt is `$ `. Suites address its Window as 0:0.0 and read that prompt back.
# Every later Pane and Window runs the same bash, through `default-command`:
# tmux's own default is your login shell, with your config and your prompt.
# The server has one hook, as a real Host often does: a foreground `run-shell`
# on `after-select-pane`. It runs in the queue of the client that selected the
# Pane, so tmux writes one more reply block to the app after each `select-pane`,
# with flags 0. Without it, a suite cannot see an app that pairs that block
# with one of its own commands.
#
# The suites drive the app with the agent-device version in package.json, and
# no other (e2e/lib/agent-device-path.sh says why).
#
# When the command ends, also when it fails, the sandbox's tmux server and sshd
# are stopped, its folder is removed, and the app's records and settings files
# and the simulator's keyboard setting are put back. The command's exit status
# is this script's.

set -uo pipefail

. "$(dirname "$0")/wait.sh"
. "$(dirname "$0")/lib/agent-device-path.sh"
. "$(dirname "$0")/lib/agent-device.sh"
. "$(dirname "$0")/lib/metro.sh"

APP=dev.muxify.app

# The physical path, because tmux reports its socket under /private/tmp on
# macOS, and cleanup kills only a server whose socket is inside ROOT.
# Before anything is made or changed: on a wrong Host CLI the suite cannot prove anything.
HOST_CLI_DIR=${MUXIFY_HOST_CLI_DIR:-"$(cd "$(dirname "$0")/../.." && pwd)/muxify-shell/build/host-cli"}
python3 -I "$(dirname "$0")/host_cli.py" check "$HOST_CLI_DIR" --published || exit 1
ROOT=$(cd "$(mktemp -d /tmp/muxify-e2e.XXXXXX)" && pwd -P) || exit 1
# A simctl call that hangs (a stuck `simctl launch` of the agent-device daemon
# blocks every app call of the simulator) would hold the suite until its time
# limit; this fails it in a minute and names the cure.
if ! container=$(timeout 60 xcrun simctl get_app_container "${MUXIFY_E2E_DEVICE:-booted}" "$APP" data); then
  echo "FAIL: simctl get_app_container gave no answer in 60 s. When 'xcrun simctl listapps booted' hangs too, a simctl call is stuck: stop the agent-device daemon (pkill -f agent-device/dist/src/internal/daemon.js) and run again." >&2
  exit 1
fi
DOCUMENTS="$container/Documents"
RECORDS="$DOCUMENTS/muxify-records.json"
SETTINGS="$DOCUMENTS/muxify-settings.json"
ISOLATED_FILES=(muxify-go-to.json muxify-go-to-sections.json muxify-link-faults.json)
# GameController's answer for a Debug build, which the run fixes (ADR 0065), and the key log.
KEYBOARD_FIXTURE="$DOCUMENTS/muxify-e2e.json"

# The app holds its records and settings in memory and writes them back, so it
# must not run while the files are swapped under it. An app that still runs
# after the files are put back writes the run's settings into the simulator's
# own file, and every later run starts from them: in December a suite's font
# size stayed so, and the selection suite failed for days. `simctl terminate`
# can time out on a busy Mac and say nothing, so this asks launchd whether the
# app still has a process, and fails when it has one after a second stop.
app_pid() {
  xcrun simctl spawn "${MUXIFY_E2E_DEVICE:-booted}" launchctl list 2>/dev/null \
    | awk -v job="UIKitApplication:$APP[" 'index($3, job) == 1 && $1 != "-" { print $1 }'
}
app_stopped() { [ -z "$(app_pid)" ]; }
stop_app() {
  local _
  for _ in 1 2; do
    timeout 30 xcrun simctl terminate "${MUXIFY_E2E_DEVICE:-booted}" "$APP" >/dev/null 2>&1
    wait_until 10 "the app to stop" app_stopped 2>/dev/null && return 0
  done
  echo "FAIL: the app still runs after two stops (pid $(app_pid)), so it can write the run's records and settings over the simulator's own" >&2
  return 1
}

# iOS minimizes the software keyboard to a bar with no keys while it believes
# a hardware keyboard is attached, and the simulator attaches and detaches its
# virtual one on its own schedule. AutomaticMinimizationEnabled is the iOS
# setting behind that, so with it off every run gets the full keyboard that the
# suites press keys on, whatever the simulator has attached.
keyboard_minimization() {
  xcrun simctl spawn "${MUXIFY_E2E_DEVICE:-booted}" defaults "$1" com.apple.keyboard.preferences AutomaticMinimizationEnabled "${@:2}"
}

# The Debug app's Fast Refresh, in its React Native dev settings. A file that
# an agent saves in the worktree that Metro serves would otherwise remount the
# screens under a running suite: in run 20261211T102515Z an edit of
# src/tmux/attach.ts gave edge-drawer a new Terminal Screen with no Host.
# The setting is in the app's container, which "defaults <bundle id>" does not
# reach, so the domain is the container's plist. Prints true or false; React
# Native's own default is on.
DEV_PREFERENCES="$container/Library/Preferences/$APP"
fast_refresh() {
  plutil -extract RCTDevMenu.hotLoadingEnabled raw "$DEV_PREFERENCES.plist" 2>/dev/null || echo true
}
set_fast_refresh() {
  xcrun simctl spawn "${MUXIFY_E2E_DEVICE:-booted}" defaults write "$DEV_PREFERENCES" RCTDevMenu -dict-add hotLoadingEnabled -bool "$1"
}

# The accessibility tree at a failure. A suite's fail() closes its agent-device
# session before this cleanup runs, and a snapshot needs one: open a session on
# the app that still runs, with no relaunch, so the tree shows the failed screen.
evidence_tree() {
  local device=(--udid "${MUXIFY_E2E_DEVICE:-${SIMULATOR_UDID:-booted}}") tree
  tree=$(agent-device snapshot "${device[@]}" 2>&1)
  if [[ "$tree" == *SESSION_NOT_FOUND* ]] && agent-device open "$APP" "${device[@]}" >/dev/null 2>&1; then
    tree=$(agent-device snapshot "${device[@]}" 2>&1)
    agent-device close "${device[@]}" >/dev/null 2>&1
  fi
  printf '%s\n' "$tree"
}

cleanup() {
  status=$?
  # e2e/run.sh keeps what a failed suite left on screen, which stop_app ends.
  if [ "$status" != 0 ] && [ -n "${MUXIFY_E2E_EVIDENCE:-}" ]; then
    mkdir -p "$MUXIFY_E2E_EVIDENCE"
    xcrun simctl io "${MUXIFY_E2E_DEVICE:-booted}" screenshot "$MUXIFY_E2E_EVIDENCE/screen.png" >/dev/null 2>&1
    evidence_tree >"$MUXIFY_E2E_EVIDENCE/tree.txt" 2>&1
    # Each thread's stack, 3 s: a frozen app shows what holds its JS thread
    # (com.facebook.react.runtime.JavaScript) or its main thread.
    pid=$(app_pid)
    [ -n "$pid" ] && timeout 30 sample "$pid" 3 -file "$MUXIFY_E2E_EVIDENCE/threads.txt" >/dev/null 2>&1
  fi
  stop_app || still_running=1
  socket=$(TMUX_TMPDIR="$ROOT" env -u TMUX -u TMUX_PANE tmux display -p '#{socket_path}' 2>/dev/null)
  case "$socket" in
    "$ROOT"/*) TMUX_TMPDIR="$ROOT" env -u TMUX -u TMUX_PANE tmux kill-server >/dev/null 2>&1 ;;
  esac
  [ -f "$ROOT/sshd.pid" ] && kill "$(cat "$ROOT/sshd.pid")" 2>/dev/null
  for file in "$RECORDS" "$SETTINGS"; do
    [ -f "$ROOT/saved/${file##*/}" ] && cp "$ROOT/saved/${file##*/}" "$file"
  done
  [ -f "$ROOT/saved/${SETTINGS##*/}.absent" ] && rm -f "$SETTINGS"
  rm -f "$KEYBOARD_FIXTURE" "$DOCUMENTS/muxify-e2e-link-fault.json" "$DOCUMENTS/muxify-ui-state" "$DOCUMENTS/muxify-edge-pop"
  [ -s "$ROOT/ui-notes" ] && sed 's/^/sandbox: /' "$ROOT/ui-notes"
  for name in "${ISOLATED_FILES[@]}"; do
    if [ -f "$ROOT/saved/$name" ]; then
      mv -f "$ROOT/saved/$name" "$DOCUMENTS/$name"
    elif [ -f "$ROOT/saved/$name.absent" ]; then
      rm -f "$DOCUMENTS/$name"
    fi
  done
  # Only what the setup changed: it set false in both.
  case "$(cat "$ROOT/saved/fast-refresh" 2>/dev/null)" in
    '' | false) ;;
    *) set_fast_refresh "$(cat "$ROOT/saved/fast-refresh")" ;;
  esac
  case "$(cat "$ROOT/saved/keyboard-minimization" 2>/dev/null)" in
    1) keyboard_minimization write -bool true ;;
    unset) keyboard_minimization delete 2>/dev/null ;;
  esac
  agent_device_server_stop
  rm -rf "$ROOT"
  # The files are back, but an app that still runs can write over them.
  [ -z "${still_running:-}" ] || exit $(( status ? status : 1 ))
}
trap cleanup EXIT

PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
mkdir -p "$ROOT/state" "$ROOT/saved" "$ROOT/home"
ssh-keygen -q -t ed25519 -N '' -f "$ROOT/host_key" || exit 1
if [ -n "${MUXIFY_E2E_AUTHORIZED_KEY:-}" ]; then
  cp "$MUXIFY_E2E_AUTHORIZED_KEY" "$ROOT/authorized_keys" || exit 1
else
  . "$(dirname "$0")/lib/app-identity.sh"
  app_identity_pub >"$ROOT/authorized_keys"
fi
chmod 600 "$ROOT/authorized_keys"

cat >"$ROOT/sshd_config" <<EOF
Port $PORT
ListenAddress 127.0.0.1
HostKey $ROOT/host_key
PidFile $ROOT/sshd.pid
UsePAM no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthorizedKeysFile .ssh/authorized_keys $ROOT/authorized_keys
# The sandbox's own key file is under /tmp, which StrictModes refuses.
StrictModes no
SetEnv MUXIFY_CONFIG=$ROOT/config.yaml MUXIFY_RUNTIME_DIR=$ROOT/run HOME=$ROOT/home XDG_STATE_HOME=$ROOT/state XDG_CONFIG_HOME=$ROOT/xdg-config CLAUDE_CONFIG_DIR=$ROOT/claude-config CODEX_HOME=$ROOT/home/.codex LC_CTYPE=en_US.UTF-8 TMUX_TMPDIR=$ROOT PATH=$ROOT/bin:$(dirname "$(command -v tmux)"):/usr/bin:/bin:/usr/sbin:/sbin
EOF

REAL_MUXIFY="$HOST_CLI_DIR/muxify-darwin-$(uname -m)"
# The Chat suites take their Transcript fixtures and hook from the desktop repo
# of MUXIFY_E2E_MUXIFY: by default the one whose Host CLI was just checked.
export MUXIFY_E2E_MUXIFY=${MUXIFY_E2E_MUXIFY:-$REAL_MUXIFY}
echo "sandbox: muxify is $REAL_MUXIFY"
mkdir -p "$ROOT/bin"
cat >"$ROOT/bin/muxify" <<EOF
#!/bin/sh
if [ "\$1" = server ] && [ -f "$ROOT/no-host-server" ]; then
  echo "muxify: unknown command \"server\"" >&2
  exit 2
fi
if [ "\$1" = browser ]; then
  echo "\$*" >>"$ROOT/browser-calls"
  echo "cannot reach Muxify: Muxify does not serve the Browser of this tmux server." >&2
  exit 1
fi
exec "$REAL_MUXIFY" "\$@"
EOF
chmod +x "$ROOT/bin/muxify"
cat >"$ROOT/bin/stored-tabs" <<'EOF'
#!/bin/sh
# stored-tabs <window> [<active tab's index> <url>...]: the Tabs desktop Muxify stores for a Window.
window=$1
shift
if [ $# -eq 0 ]; then
  exec tmux set-option -wqu -t "$window" @muxify_tabs \; set-option -wqu -t "$window" @muxify_active_tab
fi
active=$1
shift
exec tmux set-option -wq -t "$window" @muxify_tabs "$*" \; set-option -wq -t "$window" @muxify_active_tab "$active"
EOF
chmod +x "$ROOT/bin/stored-tabs"

/usr/sbin/sshd -f "$ROOT/sshd_config" -E "$ROOT/sshd.log" || { cat "$ROOT/sshd.log"; exit 1; }
wait_until 5 "the sandbox sshd on port $PORT" nc -z 127.0.0.1 "$PORT" \
  || { echo "the sandbox sshd did not start"; cat "$ROOT/sshd.log"; exit 1; }

stop_app || exit 1
cp "$RECORDS" "$ROOT/saved/" || exit 1
# An app that was never used has no settings file: no suite ran on this simulator yet.
if [ -f "$SETTINGS" ]; then cp "$SETTINGS" "$ROOT/saved/"; else touch "$ROOT/saved/${SETTINGS##*/}.absent"; fi || exit 1
use_metro_of "$(dirname "$0")/.." "${MUXIFY_E2E_DEVICE:-booted}" "$container" || exit 1
# The saved Dev Host and the sandbox use the same Host id. Give the sandbox
# empty Go to caches and no saved Tests, then restore the original files.
for name in "${ISOLATED_FILES[@]}"; do
  if [ -f "$DOCUMENTS/$name" ]; then
    mv "$DOCUMENTS/$name" "$ROOT/saved/$name" || exit 1
  else
    touch "$ROOT/saved/$name.absent" || exit 1
  fi
done
# Each write is a process in the simulator, 0.4 s: a setting that has the
# run's value already gets none, here and in cleanup.
{ keyboard_minimization read 2>/dev/null || echo unset; } >"$ROOT/saved/keyboard-minimization"
[ "$(cat "$ROOT/saved/keyboard-minimization")" = 0 ] || keyboard_minimization write -bool false || exit 1
fast_refresh >"$ROOT/saved/fast-refresh" || exit 1
[ "$(cat "$ROOT/saved/fast-refresh")" = false ] || set_fast_refresh false || exit 1

# The simulator's GameController always reports the Mac's keyboard, while
# UIKit, with "Connect Hardware Keyboard" off, has none. The app then proves
# the report stale on each open and each split, and the keyboard goes up and
# down under the suite's presses. So the run fixes GameController's answer to
# UIKit's: no keyboard (ADR 0065). A suite that tests that boundary, catalogue
# kind seam:ios-keyboard, keeps GameController's own answer, and so does
# every suite when MUXIFY_E2E_REAL_GAMECONTROLLER=1: the run that checks the
# real simulator answer everywhere.
suite_file=
for arg in "$@"; do case "$arg" in *.sh) suite_file=$arg; break ;; esac; done
# Every suite gets "keyLog": the App Log then has each hardware key's press
# and release (KeyLog in modules/key-commands).
if [ "${MUXIFY_E2E_REAL_GAMECONTROLLER:-}" = 1 ]; then
  echo '{"keyLog": true}' >"$KEYBOARD_FIXTURE" || exit 1
  echo "sandbox: GameController answers for itself (MUXIFY_E2E_REAL_GAMECONTROLLER=1)"
elif [ -n "$suite_file" ] && grep -q '^# e2e: seam:ios-keyboard' "$suite_file"; then
  echo '{"keyLog": true}' >"$KEYBOARD_FIXTURE" || exit 1
  echo "sandbox: GameController answers for itself (a seam:ios-keyboard suite)"
else
  echo '{"gameControllerKeyboard": false, "keyLog": true}' >"$KEYBOARD_FIXTURE" || exit 1
fi
python3 - "$RECORDS" "$PORT" "$SETTINGS" "${MUXIFY_E2E_AUTHORIZED_KEY:+$(id -un)}" <<'PY' || exit 1
import json, sys
path, port, settings_path, user = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4]
records = json.load(open(path))
dev = [h for h in records["hosts"] if h["address"] in ("127.0.0.1", "localhost")]
if not dev:
    sys.exit("no saved Host points at this Mac: run e2e/seed-dev-host.sh first")
ids = {h["id"] for h in dev}
for host in dev:
    host["port"] = port
if user:
    identities = {h["identityId"] for h in dev}
    for identity in records.get("identities", []):
        if identity["id"] in identities:
            identity["username"] = user
records["fingerprints"] = [f for f in records["fingerprints"] if f["hostId"] not in ids]
records["recentSessions"] = [s for s in records["recentSessions"] if s["hostId"] not in ids]
if (records.get("lastPlace") or {}).get("hostId") in ids:
    del records["lastPlace"]
if (records.get("lastOpened") or {}).get("hostId") in ids:
    del records["lastOpened"]
# topicPlaces is the name a build before Session Places gave them.
for key in ("places", "topicPlaces"):
    if key in records:
        records[key] = [p for p in records[key] if p.get("hostId") not in ids]
json.dump(records, open(path, "w"))
# Every run starts from the default settings, not from the simulator's file:
# a font size or a Chat View setting left there by a suite, or by hand, would
# change what each later suite sees.
json.dump({"homeTab": "sessions", "hostScreenTabs": {host: "sessions" for host in ids}}, open(settings_path, "w"))
PY

sandboxed() {
  MUXIFY_E2E_ROOT="$ROOT" MUXIFY_CONFIG="$ROOT/config.yaml" MUXIFY_RUNTIME_DIR="$ROOT/run" XDG_STATE_HOME="$ROOT/state" TMUX_TMPDIR="$ROOT" \
    CLAUDE_CONFIG_DIR="$ROOT/claude-config" CODEX_HOME="$ROOT/home/.codex" PATH="$ROOT/bin:$PATH" env -u TMUX -u TMUX_PANE "$@"
}

: >"$ROOT/config.yaml"
SHELL_COMMAND="env PS1='\$ ' BASH_SILENCE_DEPRECATION_WARNING=1 bash --noprofile --norc"
sandboxed tmux -f /dev/null new-session -d -s 0 -c "$ROOT" "$SHELL_COMMAND" || exit 1
sandboxed tmux set -g default-command "$SHELL_COMMAND" || exit 1
sandboxed tmux set-hook -g after-select-pane 'run-shell "true"' || exit 1

# Every agent-device call of the command goes to warm agent-device processes (e2e/lib/agent-device.sh).
agent_device_server_start "$ROOT"
export -f agent-device agent_device_quiet
# The app writes whether its screen still moves to this file, once the file is there (e2e/lib/agent-device.sh).
export MUXIFY_E2E_UI_STATE="$DOCUMENTS/muxify-ui-state" MUXIFY_E2E_UI_NOTES="$ROOT/ui-notes"
: >"$MUXIFY_E2E_UI_STATE" || exit 1

# Only the sandbox writes this file. Keep its inode so File.watch sees the next command.
link_fault() { # on|off|prepare <name> [settings JSON]
  local action=$1 name=$2 settings=${3:-'{}'} file token
  file="$(dirname "$MUXIFY_E2E_UI_STATE")/muxify-e2e-link-fault.json"
  token=$(python3 - "$file" "$action" "$name" "$settings" <<'PY'
import json, sys, uuid
file, action, name, settings = sys.argv[1:]
assert action in ('on', 'off', 'prepare')
token = uuid.uuid4().hex
command = dict(action='on' if action == 'prepare' else action, id=name, token=token, settings=json.loads(settings))
with open(file, 'w') as stream:
    stream.write(json.dumps(command))
print(token)
PY
  ) || return 1
  if [ "$action" = prepare ]; then
    export MUXIFY_E2E_FAULT_TOKEN=$token
    return 0
  fi
  link_fault_wait "$action" "$name" "$token"
}

link_fault_wait() {
  local line="link fault: $2 $1 (set by the e2e sandbox) ${3:-${MUXIFY_E2E_FAULT_TOKEN:?}}"
  local logs="$(dirname "$MUXIFY_E2E_UI_STATE")/muxify-logs"
  if ! wait_until 12 "$line" grep -rqF "$line" "$logs"; then
    echo "FAIL: no sandbox Link Fault acknowledgement: $line" >&2
    return 1
  fi
  echo "ok: $line"
}
export -f link_fault link_fault_wait
: >"$DOCUMENTS/muxify-e2e-link-fault.json" || exit 1

echo "sandbox: $ROOT, sshd on 127.0.0.1:$PORT"
sandboxed "$@"
