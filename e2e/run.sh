#!/bin/bash
#
# Runs the e2e suites one at a time on one simulator, and gives each a verdict:
#
#   PASS   it passed
#   FLAKY  it failed, then passed when it ran again: a timing or state bug to
#          fix, not noise. It fails the run, unless a known-flake record at
#          the suite excuses it (e2e/known_flakes.py).
#   FAIL   it failed in every try, or it passed with an open escape record,
#          or failed at another step than the record says
#   TOOL   it failed with a signature that agent-device caused (e2e/failure_cause.py):
#          not the app or the suite. It gets no second try, and it fails the run,
#          because the suite proved nothing. scripts/full-run.sh counts it for
#          each suite and does not count it as a failure of master.
#   XFAIL  it failed as its open escape record says (e2e/escapes.py): the
#          bug it reproduces is not fixed yet. The run does not fail on it.
#
# A run of every suite runs a failed suite once more, unless the failure has a
# cause outside the suite that a second try does not change, such as the
# simulator's keyboard state (e2e/failure_cause.py): its verdict is FAIL, with
# the cause in summary.txt and results.json. A run of named suites is
# the loop of an edit: a second try there doubles the wait for a failure, so it
# runs a suite again only when a known-flake record matches the failure. A
# record gives the reruns it names, 1 or 2, in either run.
#
# A jest: suite needs no simulator. It runs with no `scripts/ios-sim`, and a run of
# only jest: suites does not touch a simulator. Each jest: suite gets a tmux
# folder of its own under /tmp, and the run stops the tmux servers in it, and
# only those, before it removes the folder. `--no-jest` leaves the jest: suites
# out of a run of every suite: scripts/full-run.sh runs them beside the device
# suites, not in the queue for the simulator.
#
# Between suites, it puts the simulator back to a known state: no agent-device
# session, no system alert, the app not running. A suite that fails half way
# leaves these behind, and without the reset every suite after it fails too.
#
# Each run keeps its evidence in build/e2e/runs/<run>/: the output of each
# attempt, and for each failure a screenshot, the accessibility tree and the
# app's logs, which the app replaces after 5 launches. summary.txt and
# results.json list the verdicts.
#
# A suite is an e2e/*.sh that runs itself in e2e/sandbox.sh, or an
# e2e/*.test.ts with no e2e/*.sh of the same name (that one runs it).
#
# A suite runs on the iPhone simulator, or on the iPad simulator when its
# header has the line `# e2e device: ipad`: what it proves shows only on an
# iPad. A run of every suite runs the suites of the simulator it gets, so a
# full verify is one run on each (scripts/full-run.sh). A named suite on the
# other simulator stops the run before it starts.
#
# Usage, from the repo, with a booted simulator:
#
#   scripts/ios-sim run iphone -- bash e2e/run.sh                 # every iPhone suite
#   scripts/ios-sim run ipad -- bash e2e/run.sh                   # every iPad suite
#   scripts/ios-sim run iphone -- bash e2e/run.sh header go-to    # these suites
#   scripts/ios-sim run iphone -- bash e2e/run.sh --failed        # the FAIL and FLAKY suites of the last run
#   scripts/ios-sim run iphone -- bash e2e/run.sh --no-jest       # every iPhone suite that needs the simulator
#   bash e2e/run.sh jest:control-mode                             # a jest: suite: no simulator, no scripts/ios-sim
#   bash e2e/run.sh --list
#
# The suites run in a random order that a printed seed fixes; MUXIFY_E2E_SEED
# gives that order again. A speed suite (catalogue kind perf) runs last.
#
# `--repeat N` runs each named suite N times, in a random order that mixes the
# suites, and each run keeps its own log (<suite>.run<k>.log). It is the proof of
# a changed suite: a suite can pass one run and fail one run in three
# (verify skill, step 7). It runs no second try of its own. The summary ends with
# a tally for each suite, and each row of results.json has a `repeat` field, the
# number of the run (null with no --repeat). It needs named suites or --failed.
#
#   scripts/ios-sim run iphone -- env MUXIFY_E2E_TIME_SCALE=2 bash e2e/run.sh --repeat 5 header go-to
#
# A suite that passes but takes longer than its limit in e2e/timing.json gets
# SLOW: a warning, not a verdict (e2e/timing.py).
#
# The simulator is SIMULATOR_UDID (which `scripts/ios-sim run` sets) or
# MUXIFY_E2E_DEVICE. MUXIFY_E2E_TIME_SCALE (default 1) multiplies the time a
# suite may take and every e2e/wait.sh deadline: set it to 2 or 3 on a slow or
# loaded Mac. See e2e/README.md for the rules a suite follows.

set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
APP=dev.muxify.app
# The tries of a suite whose failed tries a pause broke (paused below): a Mac away for the night can sleep through two.
PAUSED_TRIES=3

suites() {
  for file in "$HERE"/*.sh; do
    grep -q '^\[ -n "${MUXIFY_E2E_ROOT:-}" \] || exec bash' "$file" && basename "$file" .sh
  done
  for file in "$HERE"/*.test.ts; do
    name=$(basename "$file" .test.ts)
    [ -e "$HERE/$name.sh" ] || echo "jest:$name"
  done
}

# --repeat N, from anywhere in the arguments.
REPEAT=1
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repeat) REPEAT=${2:-}; shift; [ $# -eq 0 ] || shift ;;
    *) args+=("$1"); shift ;;
  esac
done
case "$REPEAT" in ''|0|*[!0-9]*) echo "run.sh: --repeat takes a number of runs, 1 or more"; exit 2 ;; esac
set -- ${args[@]+"${args[@]}"}

if [ "${1:-}" = --list ]; then suites; exit 0; fi

# The simulator a suite runs on: ipad or iphone.
suite_device() {
  grep -qx '# e2e device: ipad' "$HERE/$1.sh" 2>/dev/null && echo ipad || echo iphone
}

# The suites that did not PASS in the newest run that finished.
last_failed() {
  local results
  results=$(ls -1d "$REPO"/build/e2e/runs/*/results.json 2>/dev/null | sort | tail -1)
  [ -n "$results" ] || { echo "run.sh: no finished run in build/e2e/runs" >&2; exit 2; }
  python3 -I -c 'import json, sys
print("\n".join(dict.fromkeys(r["suite"] for r in json.load(open(sys.argv[1])) if r["verdict"] not in ("PASS", "XFAIL"))))' "$results"
}
if [ "${1:-}" = --failed ]; then
  set -- $(last_failed)
  [ $# -gt 0 ] || { echo "run.sh: every suite of the last run passed"; exit 0; }
fi

NO_JEST=no
if [ "${1:-}" = --no-jest ]; then NO_JEST=yes; shift; fi

if [ "$REPEAT" -gt 1 ] && [ $# -eq 0 ]; then
  echo "run.sh: --repeat needs named suites, or --failed with failed suites"
  exit 2
fi

# A run needs a simulator unless every suite it names is a jest: suite.
needs_device=no
[ $# -gt 0 ] || needs_device=yes
for suite in "$@"; do
  case "$suite" in jest:*) ;; *) needs_device=yes ;; esac
done

DEVICE=
KIND=iphone
if [ "$needs_device" = yes ]; then
  DEVICE=${SIMULATOR_UDID:-${MUXIFY_E2E_DEVICE:-}}
  [ -n "$DEVICE" ] || { echo "run.sh: no simulator; run it as: scripts/ios-sim run iphone -- bash e2e/run.sh"; exit 2; }
  # ipad or iphone, from the name of the simulator's device type.
  KIND=$(xcrun simctl list devices --json | python3 -I -c 'import json, sys
devices = [d for found in json.load(sys.stdin)["devices"].values() for d in found if d["udid"] == sys.argv[1]]
print("ipad" if devices and "iPad" in devices[0].get("deviceTypeIdentifier", "") else "iphone")' "$DEVICE")
  for suite in "$@"; do
    case "$suite" in jest:*) continue ;; esac
    [ "$(suite_device "$suite")" = "$KIND" ] && continue
    echo "run.sh: $suite runs on the $(suite_device "$suite") simulator: scripts/ios-sim run $(suite_device "$suite") -- bash e2e/run.sh $suite"
    exit 2
  done
  # An app built from other native code fails suites far from the cause, so a run
  # on one does not start (e2e/native_build.py).
  python3 -I "$HERE/native_build.py" check "$DEVICE" || exit 2
  export MUXIFY_E2E_DEVICE=$DEVICE
  # agent-device reads each of its flags from AGENT_DEVICE_<FLAG>: every command
  # a suite runs goes to this simulator, also when another one is booted.
  export AGENT_DEVICE_UDID=$DEVICE
  . "$HERE/lib/agent-device-path.sh"
fi
export MUXIFY_E2E_TIME_SCALE=${MUXIFY_E2E_TIME_SCALE:-1}
# Every tmux of this run is a throwaway server under the run's folder; see AGENTS.md.
unset TMUX TMUX_PANE

# Two runs can start together (the jest group and a device run of the full run):
# each gets a folder of its own, one second apart.
mkdir -p "$REPO/build/e2e/runs"
while :; do
  RUN_ID=$(date -u +%Y%m%dT%H%M%SZ)
  RUN_DIR="$REPO/build/e2e/runs/$RUN_ID"
  mkdir "$RUN_DIR" 2>/dev/null && break
  sleep 1  # absence: no event says that the other run ended its second
done
# Short, because a tmux socket path must stay under 104 bytes.
TMUX_TMPDIR=$(mktemp -d /tmp/muxify-e2e-run.XXXXXX) || exit 1
export TMUX_TMPDIR
SUITE_TIMEOUT=$(( 1500 * MUXIFY_E2E_TIME_SCALE ))

selected=("$@")
if [ "$REPEAT" -gt 1 ]; then
  once=("${selected[@]}")
  selected=()
  for (( i = 0; i < REPEAT; i++ )); do selected+=("${once[@]}"); done
fi
retry=$([ $# -gt 0 ] && echo no || echo yes)
[ $# -gt 0 ] || while read -r suite; do
  case "$suite" in jest:*) [ "$NO_JEST" = yes ] && continue ;; esac
  [ "$(suite_device "$suite")" = "$KIND" ] && selected+=("$suite")
done < <(suites)
# A random order, so a suite that passes only after another one shows. The seed
# gives the same order again; the speed suites go last (e2e/budget.py).
SEED=${MUXIFY_E2E_SEED:-$RANDOM}
ordered=()
while read -r suite; do ordered+=("$suite"); done < <(python3 -I "$HERE/budget.py" order "$SEED" "${selected[@]}")
selected=("${ordered[@]}")

# Stops an agent-device daemon that lost its files. Checkouts share a daemon, which runs from the checkout that
# started it, so it breaks for all of them when that worktree goes, or only its node_modules:
# - With no start folder it can start no program: the first call that needs the runner waits 45 s and says "xcodebuild
#   not found in PATH", and the next `open` is aborted.
# - With no program file it can load no module: each call fails with "Cannot find module" or "iOS runner project not
#   found", and agent-device never replaces it.
# The next call starts a new one.
stop_daemon_without_files() {
  local pid folder program
  pid=$(agent-device daemon status --json 2>/dev/null |
    python3 -I -c 'import json, sys; print((json.load(sys.stdin).get("data") or {}).get("pid") or "")' 2>/dev/null)
  [ -n "$pid" ] || return 0
  folder=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
  program=$(ps -ww -o command= -p "$pid" 2>/dev/null | sed -nE 's#^[^ ]+ (/.*/agent-device/dist/[^ ]*\.js)( .*)?$#\1#p')
  if [ -n "$folder" ] && [ ! -d "$folder" ] || [ -n "$program" ] && [ ! -e "$program" ]; then
    agent-device daemon stop >/dev/null 2>&1
  fi
}

# The simulator as a suite expects to find it.
reset_simulator() {
  [ -n "$DEVICE" ] || return 0
  stop_daemon_without_files
  # Every agent-device session on this simulator, this repo's or one that
  # another workspace left: `scripts/ios-sim run` gave the simulator to this run, and
  # any session still on it makes each `open` fail with DEVICE_IN_USE. Only the
  # daemon that has a session can close it, and a claim names that daemon's folder.
  { agent-device session list --json 2>/dev/null
    agent-device device status --platform ios --udid "$DEVICE" --json 2>/dev/null
  } | python3 -I -c '
import json, sys
for document in sys.stdin.read().replace("}\n{", "}\0{").split("\0"):
    if not document.strip():
        continue
    data = json.loads(document).get("data") or {}
    for session in data.get("sessions", []):
        print(session.get("address") or session.get("name", ""), "", sep="\t")
    for claim in data.get("claims", []):
        owner = claim.get("owner") or {}
        print(owner.get("session", ""), owner.get("stateDir", ""), sep="\t")' | sort -u |
    while IFS=$'\t' read -r session folder; do
      [ -n "$session" ] && agent-device close --session "$session" ${folder:+--state-dir "$folder"} >/dev/null 2>&1
    done
  # A system alert outlives the app: "Open in “muxify”?" after a link, for one.
  # agent-device looks for a system alert on SpringBoard first, whatever app
  # its session has, so a session on the device finds it with no launch of the
  # app (2.3 s) and no look through the app's own tree (1 s). The app's own
  # alerts end with the app.
  # A simctl call can hang on a loaded Mac, and with no limit one such call
  # stops the whole run: each call here has one.
  if timeout 60 agent-device open --platform ios --udid "$DEVICE" >/dev/null 2>&1; then
    # `alert dismiss` waits 2 s for an alert to come. One that outlived the app is
    # there already, so one look with `alert get` decides, and a run with no alert waits for none.
    agent-device alert get >/dev/null 2>&1 && agent-device alert dismiss >/dev/null 2>&1
    agent-device close >/dev/null 2>&1
  fi
  timeout 30 xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1
}

# The app's logs of a failure. The screen and its tree come from
# e2e/sandbox.sh, which takes them before it stops the app.
keep_evidence() {  # $1 = folder
  mkdir -p "$1"
  [ -n "$DEVICE" ] || return 0
  logs="$(xcrun simctl get_app_container "$DEVICE" "$APP" data 2>/dev/null)/Documents/muxify-logs"
  [ -d "$logs" ] && cp -R "$logs" "$1/app-logs"
}

# Stops the tmux servers in a throwaway folder, and only those. A server stops
# only when tmux itself says its socket is in the folder (AGENTS.md).
stop_tmux_servers() {  # $1 = folder
  local socket path real
  # tmux prints the real path: /tmp is /private/tmp on a Mac.
  real=$(cd "$1" 2>/dev/null && pwd -P) || return 0
  for socket in "$1"/tmux-*/*; do
    [ -S "$socket" ] || continue
    path=$(env -u TMUX -u TMUX_PANE tmux -S "$socket" display -p '#{socket_path}' 2>/dev/null)
    case "$path" in "$real"/*) env -u TMUX -u TMUX_PANE tmux -S "$socket" kill-server 2>/dev/null ;; esac
  done
}

attempt() {  # $1 = suite, $2 = log file
  local status folder=
  case "$1" in
    jest:*)
      cmd=(pnpm exec jest --testPathIgnorePatterns /node_modules/ --runTestsByPath "e2e/${1#jest:}.test.ts")
      # Its own folder: the suite finds no tmux server of an earlier suite.
      folder=$(mktemp -d /tmp/muxify-e2e-jest.XXXXXX) || return 1
      ;;
    *) cmd=(bash "e2e/$1.sh") ;;
  esac
  # The stamps say which step of a slow suite took the time (python3 -I e2e/timing.py steps).
  (cd "$REPO" && MUXIFY_E2E_EVIDENCE="${2%.log}.failure" timeout "$SUITE_TIMEOUT" env ${folder:+TMUX_TMPDIR=$folder} "${cmd[@]}") 2>&1 \
    | python3 -I "$HERE/timing.py" stamp >"$2"
  status=${PIPESTATUS[0]}
  [ -z "$folder" ] || { stop_tmux_servers "$folder"; rm -rf "$folder"; }
  return "$status"
}

# What stopped a try from outside since its marks, or nothing: this Mac slept (e2e/slept.py), or the simulator stopped
# starting processes (e2e/spawn_stall.py). Either way the app and the suite's clock did not run together,
# so the failed try proved nothing.
paused() {  # $1 = mark of e2e/slept.py, $2 = epoch seconds of the try's start
  local seconds
  seconds=$(python3 -I "$HERE/slept.py" since "$1")
  [ "$seconds" -gt 0 ] && { echo "this Mac slept for $seconds s"; return; }
  seconds=$(python3 -I "$HERE/spawn_stall.py" since "$2" "$DEVICE")
  [ "$seconds" -gt 0 ] && echo "the simulator started no process for $seconds s"
}

load() {
  python3 -I -c 'import os; print(os.getloadavg()[0])'
}

# One field of a known-flake record, as known_flakes.py prints it.
field() {
  python3 -I -c 'import json, sys; print(json.loads(sys.argv[1])[sys.argv[2]])' "$1" "$2"
}

failed=0
results=()
slow=0
echo "$SEED" >"$RUN_DIR/seed"
echo "run $RUN_ID: ${#selected[@]} suite(s), seed $SEED, evidence in ${RUN_DIR#"$REPO"/}"
echo "The same order again: MUXIFY_E2E_SEED=$SEED"
for suite in "${selected[@]}"; do
  name=${suite//:/-}
  repeat=-
  if [ "$REPEAT" -gt 1 ]; then
    counter=count_${name//[^a-zA-Z0-9]/_}
    repeat=$(( ${!counter:-0} + 1 ))
    printf -v "$counter" %s "$repeat"
    name=$name.run$repeat
  fi
  start=$(date +%s) start_load=$(load) start_asleep=$(python3 -I "$HERE/slept.py" mark) slept=0 pause=
  reset_simulator
  record=
  escape=$(python3 -I "$HERE/escapes.py" open "$suite")
  if [ -n "$escape" ]; then
    # An open escape record: the suite reproduces a bug that is not fixed yet.
    if attempt "$suite" "$RUN_DIR/$name.log"; then
      verdict=FAIL
      echo "$suite passes, but its escape record at $(field "$escape" where) is open: when the bug is fixed, set its state to fixed"
    elif python3 -I "$HERE/escapes.py" expected "$suite" "$RUN_DIR/$name.log"; then
      verdict=XFAIL
    else
      keep_evidence "$RUN_DIR/$name.failure"
      verdict=FAIL
      echo "$suite fails, but not with the FAIL: line that its escape record at $(field "$escape" where) expects: \"$(field "$escape" fails)\""
    fi
  else
    if attempt "$suite" "$RUN_DIR/$name.log"; then
      verdict=PASS
    else
      keep_evidence "$RUN_DIR/$name.failure"
      verdict=FAIL
      # A pause from outside (paused): a second try, and a pass then is no flake.
      pause=$(paused "$start_asleep" "$start")
      [ -n "$pause" ] || record=$(python3 -I "$HERE/known_flakes.py" match "$suite" "$RUN_DIR/$name.log")
      if [ -n "$pause" ]; then
        reruns=1
        printf '%s\t%s\n' "$suite" "$pause" >>"$RUN_DIR/causes.tsv"
        echo "$suite: $pause during the try, so the failure says nothing about the suite: a second try" | tee -a "$RUN_DIR/summary.txt"
      elif [ -n "$record" ]; then reruns=$(field "$record" reruns)
      elif [ "$retry" = yes ] && cause=$(python3 -I "$HERE/failure_cause.py" env "$RUN_DIR/$name.log"); then
        reruns=0
        printf '%s\t%s\n' "$suite" "$cause" >>"$RUN_DIR/causes.tsv"
        echo "$suite: no second try, because the cause is outside the suite: $cause" | tee -a "$RUN_DIR/summary.txt"
      elif cause=$(python3 -I "$HERE/failure_cause.py" tool "$RUN_DIR/$name.log"); then
        reruns=0
        verdict=TOOL
        printf '%s\t%s\n' "$suite" "$cause" >>"$RUN_DIR/causes.tsv"
        echo "$suite: agent-device failed, not the app or the suite: $cause" | tee -a "$RUN_DIR/summary.txt"
      elif [ "$retry" = yes ]; then reruns=1
      else reruns=0
      fi
      for (( n = 1; n <= reruns; n++ )); do
        log="$RUN_DIR/$name.rerun$([ "$n" = 1 ] || echo "$n").log"
        reset_simulator
        try_asleep=$(python3 -I "$HERE/slept.py" mark) try_start=$(date +%s)
        if attempt "$suite" "$log"; then
          verdict=$([ -n "$pause" ] && echo PASS || echo FLAKY)
          break
        fi
        keep_evidence "${log%.log}.failure"
        # A second try that a pause broke says nothing either: one more, up to PAUSED_TRIES tries in all.
        try_pause=$(paused "$try_asleep" "$try_start")
        if [ -n "$try_pause" ] && [ "$n" -eq "$reruns" ] && [ "$n" -lt $(( PAUSED_TRIES - 1 )) ]; then
          reruns=$(( n + 1 ))
          echo "$suite: $try_pause during try $(( n + 1 )): another try" | tee -a "$RUN_DIR/summary.txt"
        fi
      done
    fi
  fi
  excused=-
  if [ "$verdict" = FLAKY ] && [ -n "$record" ]; then
    excused=$(field "$record" where)
  elif [ "$verdict" != PASS ] && [ "$verdict" != XFAIL ]; then
    failed=1
  fi
  seconds=$(( $(date +%s) - start ))
  printf '%-7s %-26s %5ss%s%s\n' "$verdict" "$suite" "$seconds" "$([ "$repeat" = - ] || echo "  run $repeat/$REPEAT")" "$([ "$excused" = - ] || echo "  excused by $excused")" | tee -a "$RUN_DIR/summary.txt"
  [ "$excused" = - ] || echo "        set its seen to: $(date +%Y-%m-%d) run $RUN_ID"
  pace=-
  slept=$(python3 -I "$HERE/slept.py" since "$start_asleep")
  if [ "$verdict" = PASS ] && [ "$slept" -gt 0 ]; then
    echo "        this Mac slept for $slept s: the time of $suite is not judged" | tee -a "$RUN_DIR/summary.txt"
  elif [ "$verdict" = PASS ] && [ -n "$pause" ]; then
    echo "        $pause: the time of $suite is not judged" | tee -a "$RUN_DIR/summary.txt"
  elif [ "$verdict" = PASS ]; then
    { read -r pace; message=$(cat); } < <(python3 -I "$HERE/timing.py" pace "$suite" "$seconds" "$start_load" "$(load)")
    [ -z "$message" ] || echo "$message" | tee -a "$RUN_DIR/summary.txt"
    [ "$pace" = SLOW ] && slow=$((slow + 1))
  fi
  results+=("$suite $verdict $seconds $excused $pace $repeat")
done
reset_simulator

printf '%s\n' "${results[@]}" | python3 -I -c '
import json, pathlib, sys
causes = pathlib.Path(sys.argv[1])
causes = dict(line.split("\t", 1) for line in causes.read_text().splitlines()) if causes.exists() else {}
rows = [dict(zip(("suite", "verdict", "seconds", "known_flake", "pace", "repeat"), line.split())) for line in sys.stdin]
rows = [dict(row, **{key: None for key in ("known_flake", "pace", "repeat") if row[key] == "-"}) for row in rows]
rows = [dict(row, repeat=None if row["repeat"] is None else int(row["repeat"])) for row in rows]
print(json.dumps([dict(row, cause=causes.get(row["suite"])) for row in rows], indent=1))' "$RUN_DIR/causes.tsv" >"$RUN_DIR/results.json"

# Stop the tmux servers a suite left in this run's folder, and only those.
stop_tmux_servers "$TMUX_TMPDIR"
rm -rf "$TMUX_TMPDIR"

# With --repeat: how many of its runs each suite passed.
[ "$REPEAT" -gt 1 ] && python3 -I -c '
import json, sys
rows = json.load(open(sys.argv[1]))
for suite in dict.fromkeys(row["suite"] for row in rows):
    verdicts = [row["verdict"] for row in rows if row["suite"] == suite]
    print("%s: %d of %d runs PASS (%s)" % (suite, verdicts.count("PASS"), len(verdicts), " ".join(verdicts)))' "$RUN_DIR/results.json" | tee -a "$RUN_DIR/summary.txt"

grep -q '^FLAKY' "$RUN_DIR/summary.txt" && echo "FLAKY suites passed only on a second try: each is a bug to fix. One with no known-flake record fails the run (e2e/README.md)."
[ "$slow" = 0 ] || echo "$slow suite(s) passed, but over their time limit in e2e/timing.json: a warning, the run does not fail. A suite that became slow is a regression to find; when it became slower on purpose, set its limit with python3 -I e2e/timing.py update."
if [ "$failed" = 1 ]; then
  [ -n "$DEVICE" ] && echo "Run the failed suites again: scripts/ios-sim run $KIND -- bash e2e/run.sh --failed" \
    || echo "Run the failed suites again: bash e2e/run.sh --failed"
  echo "A suite that fails on origin/master too is not from your change, and it still needs an owner: add it to the open issue \"Full verify failed on master\", or open that issue. A line in a PR body is not enough."
fi
exit $failed
