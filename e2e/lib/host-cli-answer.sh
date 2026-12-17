# A suite that needs a still Host Server waits here for the app's Host CLI install to end.
#
#   . "$HERE/wait.sh"               # for wait_until and fail
#   . "$HERE/lib/host-cli-answer.sh"
#   host_cli_settled                 # after the app connected; needs DEVICE and APP
#
# The app runs the Host CLI install once it connects, and logs its answer. The `muxify` on the sandbox's PATH is the
# local build: when it is as new as the published one or newer, the answer is current or kept, and nothing changes.
# After installed or updated, the app starts its Host Server again, and a hook that waits across that restart loses
# its watcher, so the steps start after the Host Server is live again.

# The Host CLI answers and the Host Server starts in the Log of this launch, oldest first: "Host CLI: <outcome>" or
# "Host Server: live".
host_lines() {
  local logs launch
  logs="$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/muxify-logs"
  launch=$(basename "$(ls "$logs"/*.jsonl 2>/dev/null | sort | tail -1)" | cut -d. -f1)
  [ -n "$launch" ] || return 1
  cat "$logs/$launch".*.jsonl | grep -oE ': Host (CLI: [a-z]+|Server: live)' | cut -c3-
}
host_cli_outcome() { host_lines | grep '^Host CLI: ' | tail -1 | cut -d' ' -f3; }
live_after_install() { host_lines | sed -n '/^Host CLI: /,$p' | grep -q '^Host Server: live'; }

# Returns when the install answered, and after installed or updated, when the Host Server is live again.
host_cli_settled() {
  local outcome
  if wait_until 60 host_cli_outcome host_cli_outcome; then
    outcome=$(host_cli_outcome)
    echo "note: the Host CLI install answered $outcome"
    case $outcome in
      installed | updated) wait_until 10 live_after_install live_after_install || fail "no live Host Server in 10 s after the Host CLI $outcome" ;;
    esac
  else
    echo "note: the Host CLI install gave no answer in 60 s"
  fi
}
