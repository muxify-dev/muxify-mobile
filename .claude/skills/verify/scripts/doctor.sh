#!/bin/bash
# Read-only: tells whether this checkout is ready for an e2e run. Exit 1 when it is not.
# It boots no simulator, starts no process, and changes no file.
repo=$(cd "$(dirname "$0")/../../../.." && pwd -P)
status=0
bad() { echo "NOT READY  $*"; status=1; }
ok() { echo "ok         $*"; }
note() { echo "note       $*"; }

if [ -n "${TMUX:-}${TMUX_PANE:-}" ]; then
  bad "TMUX or TMUX_PANE is set. e2e/run.sh unsets them; for a direct command prefix: env -u TMUX -u TMUX_PANE"
else
  ok "TMUX and TMUX_PANE are not set"
fi

udid=""
if command -v ios-sim >/dev/null; then
  udid=$(ios-sim udid iphone 2>/dev/null) && ok "ios-sim: iPhone simulator $udid" || bad "ios-sim has no iPhone simulator. Tell the user: 'ios-sim cleanup' makes it"
else
  bad "ios-sim is not on the PATH"
fi

version=$(agent-device --version 2>/dev/null)
if [ -z "$version" ]; then
  bad "agent-device is not on the PATH"
elif python3 -c 'import sys; v = tuple(map(int, sys.argv[1].split(".")[:2])); sys.exit(v < (0, 21))' "$version"; then
  ok "agent-device $version"
else
  bad "agent-device $version is older than 0.21 (e2e/sandbox.sh)"
fi

cli_dir=${MUXIFY_HOST_CLI_DIR:-"$(cd "$repo/.." && pwd)/muxify-shell/build/host-cli"}
if [ -x "$cli_dir/muxify-darwin-$(uname -m)" ]; then
  ok "Host CLI $cli_dir/muxify-darwin-$(uname -m) ($(cat "$cli_dir/version" 2>/dev/null))"
else
  bad "no Host CLI in $cli_dir: (cd ../muxify-shell && make host-cli), or set MUXIFY_HOST_CLI_DIR"
fi

. "$repo/e2e/lib/app-identity.sh"
if [ -n "${MUXIFY_E2E_AUTHORIZED_KEY:-}" ]; then
  ok "the sandbox's sshd takes $MUXIFY_E2E_AUTHORIZED_KEY"
elif [ -n "$(app_identity_pub)" ]; then
  ok "the sandbox's sshd takes the Dev Host Identity from .env.local"
else
  bad "no Dev Host Identity in .env.local here or in the main checkout: the app cannot log in to the sandbox. Set MUXIFY_E2E_AUTHORIZED_KEY to its public key"
fi

metro=$(lsof -nP -iTCP:8081 -sTCP:LISTEN -t 2>/dev/null | head -1)
if [ -z "$metro" ]; then
  bad "no Metro on port 8081: start one from the repo root in its own tmux pane: npx expo start --port 8081"
else
  folder=$(lsof -a -p "$metro" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
  if [ "$(cd "$folder" 2>/dev/null && pwd -P)" = "$repo" ]; then
    ok "Metro on 8081 serves this checkout (pid $metro)"
  else
    bad "Metro on 8081 (pid $metro) serves $folder, not this checkout: the suites would test that code"
  fi
fi

runs=$(pgrep -f "e2e/run.sh" | wc -l | tr -d ' ')
if [ "$runs" != 0 ]; then
  bad "an e2e/run.sh runs now. Wait for it:"
  pgrep -fl "e2e/run.sh"
else
  ok "no other e2e/run.sh"
fi

if [ -n "$udid" ]; then
  if xcrun simctl list devices booted | grep -q "$udid"; then
    data=$(xcrun simctl get_app_container "$udid" dev.muxify.app data 2>/dev/null)
    if [ -z "$data" ]; then
      bad "no dev.muxify.app on the iPhone simulator: build it (SKILL.md, Launch)"
    elif python3 -I -c 'import json, sys
records = json.load(open(sys.argv[1]))
sys.exit(not any(h["address"] in ("127.0.0.1", "localhost") for h in records["hosts"]))' "$data/Documents/muxify-records.json" 2>/dev/null; then
      ok "Debug app installed, with a saved Dev Host on this Mac"
    else
      bad "the app has no saved Host on this Mac: ios-sim run iphone -- bash e2e/seed-dev-host.sh"
    fi
    if [ -n "$data" ]; then
      stale=$(cd "$repo" && python3 -I e2e/native_build.py check "$udid") && ok "the Debug app is a build of this checkout's native code" || bad "$stale"
    fi
  else
    note "the iPhone simulator is not booted: ios-sim run boots it. The app and the Dev Host are not checked"
  fi
fi

last=$(ls -1d "$repo"/build/e2e/runs/*/results.json 2>/dev/null | sort | tail -1)
if [ -n "$last" ]; then
  run=$(basename "$(dirname "$last")")
  failed=$(python3 -I -c 'import json, sys
print(" ".join(r["suite"] + "=" + r["verdict"] for r in json.load(open(sys.argv[1])) if r["verdict"] != "PASS"))' "$last")
  note "newest run: $run; not PASS: ${failed:-none}"
else
  note "newest run: none"
fi
exit $status
