#!/bin/bash
#
# Warm agent-device processes for a whole suite (e2e/lib/agent-device-server.mjs). e2e/sandbox.sh sources this file,
# runs agent_device_server_start, and exports the function `agent-device`, so a suite's `agent-device …` and its own
# `ad` wrappers go to the server with no change. A call that the server cannot take runs the binary, as before:
# with no server, a command that reads stdin, and `test` and `replay`, whose progress the binary prints as it goes.
#
# It needs bash 4.1 or newer, for {fd} and /dev/tcp: e2e/run.sh runs every suite with the `bash` of PATH.

# Starts the server for this shell and its children, and sets MUXIFY_E2E_AD_PORT. With no server in 10 s, it
# leaves the variable unset, and every call runs the binary.
agent_device_server_start() {  # $1 = folder for the port file and the server's log
  local bin package i
  bin=$(mise which agent-device 2>/dev/null || command -v agent-device) || return 0
  package=$(cd "$(dirname "$(readlink -f "$bin")")/.." 2>/dev/null && pwd) || return 0
  [ -f "$package/dist/src/cli.js" ] || return 0
  node "$(dirname "${BASH_SOURCE[0]}")/agent-device-server.mjs" server "$package" "$1/agent-device.port" \
    >"$1/agent-device-server.log" 2>&1 &
  AGENT_DEVICE_SERVER_PID=$!
  for (( i = 0; i < 100; i++ )); do
    if [ -s "$1/agent-device.port" ]; then
      MUXIFY_E2E_AD_PORT=$(<"$1/agent-device.port")
      export MUXIFY_E2E_AD_PORT
      return 0
    fi
    kill -0 "$AGENT_DEVICE_SERVER_PID" 2>/dev/null || break
    sleep 0.1
  done
  echo "note: no agent-device server: $(tail -1 "$1/agent-device-server.log" 2>/dev/null); each call starts agent-device" >&2
}

agent_device_server_stop() {
  [ -z "${AGENT_DEVICE_SERVER_PID:-}" ] || kill "$AGENT_DEVICE_SERVER_PID" 2>/dev/null
}

agent-device() {
  local fd header code length stderr arg name names
  case "${1:-}" in test | replay) command agent-device "$@"; return ;; esac
  for arg in "$@"; do [ "$arg" != --text-stdin ] || { command agent-device "$@"; return; }; done
  if [ -z "${MUXIFY_E2E_AD_PORT:-}" ] || ! { exec {fd}<>"/dev/tcp/127.0.0.1/$MUXIFY_E2E_AD_PORT"; } 2>/dev/null; then
    command agent-device "$@"
    return
  fi
  {
    printf '%s\0' "$PWD"
    mapfile -t names < <(compgen -e AGENT_DEVICE_)
    printf '%s\0' "${#names[@]}"
    for name in "${names[@]}"; do printf '%s\0' "$name=${!name}"; done
    printf '%s\0' "$#" "$@"
  } >&"$fd"
  if ! IFS= read -r -u "$fd" header; then
    exec {fd}>&-
    echo "agent-device: the agent-device server gave no answer to: $*" >&2
    return 1
  fi
  code=${header%% *}
  length=${header##* }
  if [ "$length" -gt 0 ]; then
    LC_ALL=C IFS= read -r -d '' -N "$length" -u "$fd" stderr
    printf '%s' "$stderr" >&2
  fi
  cat <&"$fd"
  exec {fd}>&-
  return "$code"
}
