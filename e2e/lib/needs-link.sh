# The Stop and Approval controls occupy the same space before and after the link fails.
link_picture() {
  agent-device wait stable 500 10000 "${DEVICE_ARGS[@]}" >/dev/null || fail "the Chat View did not settle"
  agent-device snapshot --json "${DEVICE_ARGS[@]}" >"$pictures/$1.json" || fail "no snapshot"
  xcrun simctl io "$DEVICE" screenshot "$pictures/$1.png" || fail "no picture"
}

link_children() {
  local child
  for child in $(pgrep -P "$1"); do
    echo "$child"
    link_children "$child"
  done
}

needs_link() {
  local control=$1 anchor=$2 pid root=$MUXIFY_E2E_ROOT
  local evidence=${MUXIFY_E2E_EVIDENCE:-$root/needs-link.failure}
  local pictures=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
  mkdir -p "$pictures" || fail "cannot save pictures"
  link_picture before
  case "$root" in /private/tmp/muxify-e2e.*|/tmp/muxify-e2e.*) ;; *) fail "expected an isolated sandbox" ;; esac
  local simulated=no
  if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ] && declare -F link_fault >/dev/null; then
    simulated=yes
    link_fault on connection.drops '{"downMs":"until-end"}' || exit 1
  else
    pid=$(cat "$root/sshd.pid") || fail "no sandbox listener"
    [[ "$pid" =~ ^[0-9]+$ ]] && [ "$pid" -gt 1 ] || fail "invalid listener PID"
    ps -p "$pid" -o command= | grep -Fq "$root/sshd_config" || fail "wrong listener"
    kill $(link_children "$pid") "$pid" 2>/dev/null
  fi
  agent-device wait 'label="Needs the link"' 20000 "${DEVICE_ARGS[@]}" >/dev/null || fail "no reason for the disabled action"
  link_picture offline
  agent-device press 'label="Needs the link"' "${DEVICE_ARGS[@]}" >/dev/null || fail "could not tap offline status"
  if [ "$simulated" = yes ]; then
    link_fault off connection.drops || exit 1
  else
    /usr/sbin/sshd -f "$root/sshd_config" -E "$root/sshd.log" || fail "could not restart sandbox listener"
  fi
  agent-device wait "$control" 45000 "${DEVICE_ARGS[@]}" >/dev/null || fail "the button did not return"
  agent-device wait absent 'label="Needs the link"' 10000 "${DEVICE_ARGS[@]}" >/dev/null || fail "the offline status stayed"
  link_picture after
  cat "$HERE/lib/Screen.swift" "$HERE/lib/NeedsLink.swift" | swift - "$pictures" "$anchor" || fail "the link status changed the layout or used the wrong colour"
}
