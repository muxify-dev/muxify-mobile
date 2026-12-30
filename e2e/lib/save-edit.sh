#!/bin/bash
# Mockup 10. Run between the first edit and Settle in edit-topic.sh.
set -euo pipefail
ROOT=${MUXIFY_E2E_ROOT:?}
DEVICE=${MUXIFY_E2E_DEVICE:?}
HERE=$(cd "$(dirname "$0")" && pwd)
evidence=${MUXIFY_E2E_EVIDENCE:-$ROOT/edit-topic.failure}
shots=${MUXIFY_E2E_SHOTS:-${evidence%.failure}.shots}
mkdir -p "$shots"

[ "${TMUX_TMPDIR:-}" = "$ROOT" ] && [ -z "${TMUX:-}${TMUX_PANE:-}" ] || exit 1
case "$ROOT" in /private/tmp/muxify-e2e.*|/tmp/muxify-e2e.*) ;; *) exit 1 ;; esac
case "$(tmux display -p '#{socket_path}')" in "$ROOT"/*) ;; *) exit 1 ;; esac
phase() { echo "$1" >"$ROOT/mode.next"; mv "$ROOT/mode.next" "$ROOT/mode"; }
phase first
mv "$ROOT/bin/muxify" "$ROOT/bin/muxify-real"
trap 'grep -A10 Traceback "$ROOT/proxy.log" || true; agent-device close >/dev/null 2>&1 || true; mv "$ROOT/bin/muxify-real" "$ROOT/bin/muxify"' EXIT
cat >"$ROOT/bin/muxify" <<EOF
#!/bin/sh
if [ "\$1" = server ]; then exec python3 "$HERE/save_proxy.py" "$ROOT" 2>>"$ROOT/proxy.log"; fi
exec "$ROOT/bin/muxify-real" "\$@"
EOF
chmod +x "$ROOT/bin/muxify"

ad() { agent-device "$@" >/dev/null; }
tap() { ad wait "role=button label=\"$1\"" 15000; ad press "role=button label=\"$1\""; }
capture() {
  ad wait "role=button label=\"$2\"" 15000
  ad wait 'label="Topic title" editable=true' 5000
  ad wait 'label="Topic Note" editable=true' 5000
  ad wait stable 400 5000
  agent-device snapshot --json >"$shots/$1.json"
  xcrun simctl io "$DEVICE" screenshot "$shots/$1.png"
}

echo 'Mockup 10. Edit a Note while its first Save waits for the Host.'
ad open dev.muxify.app --platform ios --udid "$DEVICE" --relaunch
ad wait 'label="Home view"' 15000
ad wait stable 500 10000
tap "Topic $1"
ad wait 'id="topic-title"' 20000
ad wait stable 500 10000
tap Options
tap 'Edit Topic…'
ad wait 'label="Topic Note" editable=true' 15000
ad wait stable 500 10000
ad fill 'label="Topic Note" editable=true' F
ad wait stable 500 8000
capture before Save
simulated=no
if [ "${MUXIFY_E2E_REAL_SSH:-0}" != 1 ] && declare -F link_fault >/dev/null; then
  . "$HERE/../wait.sh"
  simulated=yes
  phase saving
  link_fault on connection.slow '{"waitMs":6000}'
fi
tap Save
ad wait 'role=button label="Saving…"' 5000
ad type T
capture saving 'Saving…'
phase refuse
if [ "$simulated" = yes ]; then link_fault off connection.slow; fi
capture edited Save
tap Save
capture refused 'Try again'
phase retry
tap 'Try again'
capture retry 'Saving…'
phase no-read
capture unsure Check
phase checking
tap Check
capture checking 'Checking…'
phase done
ad wait absent 'label="Topic Note" editable=true' 15000
ad wait 'id="pane-command"' 15000
printf 'F\nFT\nFT\n' | diff -u - "$ROOT/writes"
cat "$HERE/Screen.swift" "$HERE/Save.swift" | swift - "$shots"
