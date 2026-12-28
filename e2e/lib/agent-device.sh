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
  bin=$(type -P agent-device) || return 0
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

# A tap or a key sent while UIKit still runs a transition is lost (the keyboard slides in, a sheet closes, a screen
# pops), and the accessibility tree that `wait stable` compares does not show it. So each call that acts on the
# screen first waits until the app has been quiet for 200 ms, by the file that modules/diagnostics/ios/UiStateWatch.swift
# writes: `quiet <ms>` or `busy <ms> <what moves>`. With no file, or no app writing it, there is nothing to wait for.
# When the screen still moves after 10 s × MUXIFY_E2E_TIME_SCALE, the call goes on, and MUXIFY_E2E_UI_NOTES gets a
# line for the sandbox to print: the suite then shows what never stopped.
agent_device_quiet() {  # $@ = the agent-device call
  local file=${MUXIFY_E2E_UI_STATE:-} scale=${MUXIFY_E2E_TIME_SCALE:-1} state since what now deadline whole fraction=
  case "${1:-}" in press | longpress | gesture | type | fill | scroll | back | swipe) ;; *) return 0 ;; esac
  [ -n "$file" ] && [ -f "$file" ] || return 0
  # 10 s × the scale, which can be a decimal such as 1.5, in bash's integers.
  whole=${scale%%.*}
  [[ $scale != *.* ]] || fraction=${scale#*.}
  fraction=${fraction}000
  now=${EPOCHREALTIME/[.,]/}; now=${now:0:13}
  deadline=$(( now + 10 * (10#${whole:-0} * 1000 + 10#${fraction:0:3}) ))
  while :; do
    state= since= what=
    read -r state since what <"$file" 2>/dev/null
    now=${EPOCHREALTIME/[.,]/}; now=${now:0:13}
    [ "$state" = quiet ] && (( now - ${since:-0} >= 200 )) && return 0
    # The sandbox's file before the app wrote one: the app is not running yet.
    [ -z "$state" ] && return 0
    if (( now >= deadline )); then
      [ -z "${MUXIFY_E2E_UI_NOTES:-}" ] || echo "agent-device $*: the screen still moved after 10 s × $scale: $what (written $(( now - ${since:-0} )) ms before)" >>"$MUXIFY_E2E_UI_NOTES"
      return 0
    fi
    sleep 0.05
  done
}

# run_replay <file.ad> [flags]: plays the file in the suite's own session. A file with no `close` leaves the app open for
# the next step, and a failed step leaves it open for the evidence of e2e/sandbox.sh. `agent-device test` does neither: it
# closes its session at the end, and from 0.21.42 on that ends the app (callstack/agent-device#4881).
# With no state folder named, a replay starts a daemon of its own, which starts the runner on the simulator again, and
# the first look at the screen waits for that. This names the folder of the daemon that the suite uses already.
# The timeout is for the whole file: the default of 60 s is less than the waits of one file can take.
run_replay() {
  local scale=${MUXIFY_E2E_TIME_SCALE:-1}
  scale=${scale%%.*}
  agent-device replay "$@" --state-dir "${AGENT_DEVICE_STATE_DIR:-$HOME/.agent-device}" --timeout $(( 180000 * (scale > 0 ? scale : 1) ))
}

agent-device() {
  local fd header code length stderr arg name names
  case "${1:-}" in test | replay) command agent-device "$@"; return ;; esac
  agent_device_quiet "$@"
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
