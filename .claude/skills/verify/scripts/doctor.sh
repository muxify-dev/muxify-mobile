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
udid=$("$repo/scripts/ios-sim" udid iphone 2>/dev/null) && ok "scripts/ios-sim: iPhone simulator $udid" ||
  bad "scripts/ios-sim has no iPhone simulator. Tell the user: e2e/README.md says how to make it"

. "$repo/e2e/lib/agent-device-path.sh"
version=$(agent-device --version 2>/dev/null)
wanted=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["devDependencies"]["agent-device"])' "$repo/package.json")
daemon=$(agent-device daemon status --json 2>/dev/null |
  python3 -I -c 'import json, sys; d = json.load(sys.stdin)["data"]; print(d.get("version", "") if d.get("state") == "running" else "")' 2>/dev/null)
if [ "$version" != "$wanted" ]; then
  bad "agent-device is ${version:-missing}, and package.json wants $wanted: run pnpm install (e2e/lib/agent-device-path.sh says why)"
elif [ -n "$daemon" ] && [ "$daemon" != "$wanted" ]; then
  bad "the running agent-device daemon is $daemon, and it does not serve $wanted. When no other agent uses it, stop it: pnpm exec agent-device daemon stop"
else
  ok "agent-device $version"
fi

cli_dir=${MUXIFY_HOST_CLI_DIR:-"$(cd "$repo/.." && pwd)/muxify-shell/build/host-cli"}
if cli_problem=$(python3 -I "$repo/e2e/host_cli.py" check "$cli_dir" 2>&1); then
  ok "Host CLI $cli_dir/muxify-darwin-$(uname -m) ($(cat "$cli_dir/version" 2>/dev/null))"
else
  bad "${cli_problem#host_cli: }"
fi

. "$repo/e2e/lib/app-identity.sh"
if [ -n "${MUXIFY_E2E_AUTHORIZED_KEY:-}" ]; then
  ok "the sandbox's sshd takes $MUXIFY_E2E_AUTHORIZED_KEY"
elif [ -n "$(app_identity_pub)" ]; then
  ok "the sandbox's sshd takes the Dev Host Identity from .env.local"
else
  bad "no Dev Host Identity in .env.local here or in the main checkout: the app cannot log in to the sandbox. Set MUXIFY_E2E_AUTHORIZED_KEY to its public key"
fi

. "$repo/e2e/lib/metro.sh"
if port=$(metro_port "$repo"); then
  ok "Metro on $port serves this checkout"
else
  bad "no Metro serves this checkout: start one in its own tmux pane: bash scripts/metro.sh"
fi

# Another checkout runs its suites on a simulator of its own, so only a run of this one is in the way.
runs=$(for pid in $(pgrep -f "e2e/run.sh"); do lsof -a -p "$pid" -d cwd -Fn 2>/dev/null; done | sed -n 's/^n//p' |
  grep -cE "^$repo(/|$)")
if [ "$runs" != 0 ]; then
  bad "an e2e/run.sh of this checkout runs now. Wait for it"
else
  ok "no other e2e/run.sh of this checkout"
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
      bad "the app has no saved Host on this Mac: scripts/ios-sim run iphone -- bash e2e/seed-dev-host.sh"
    fi
    if [ -n "$data" ]; then
      stale=$(cd "$repo" && python3 -I e2e/native_build.py check "$udid") && ok "the Debug app is a build of this checkout's native code" || bad "$stale"
    fi
  else
    note "the iPhone simulator is not booted: scripts/ios-sim run boots it. The app and the Dev Host are not checked"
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
