# Which Metro serves this checkout, sourced by e2e/sandbox.sh, e2e/seed-dev-host.sh, scripts/metro.sh and the doctor.
#
# A Metro serves the code of one checkout, so each checkout that runs suites has a Metro on a port of its own. A Debug
# app asks port 8081 unless its React Native dev setting RCT_jsLocation names another address, and that setting is per
# simulator.
METRO_PORTS=${METRO_PORTS:-8081-8099}

metro_listeners() { # -> "port pid" for each program that listens in METRO_PORTS
  lsof -nP -iTCP:"$METRO_PORTS" -sTCP:LISTEN -Fpn 2>/dev/null |
    awk '/^p/ { pid = substr($0, 2) } /^n/ { sub(/.*:/, ""); print $0, pid }' | sort -un
}

metro_port() { # <checkout> -> the port of the Metro that runs in it; fails when none does
  local repo port pid folder
  repo=$(cd "$1" && pwd -P) || return 1
  while read -r port pid; do
    folder=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
    [ "$folder" = "$repo" ] || continue
    curl -s -m 5 "http://localhost:$port/status" | grep -q packager-status:running || continue
    echo "$port"
    return 0
  done < <(metro_listeners)
  return 1
}

metro_free_port() { # -> the first port in METRO_PORTS on which nothing listens
  local used port
  used=" $(metro_listeners | cut -d' ' -f1 | tr '\n' ' ')"
  for ((port = ${METRO_PORTS%-*}; port <= ${METRO_PORTS#*-}; port++)); do
    case "$used" in *" $port "*) ;; *) echo "$port"; return 0 ;; esac
  done
  return 1
}

# The app reads the setting when it starts, so call this before the open. The setting is in the app's container, which
# "defaults <bundle id>" does not reach, so the domain is the container's plist.
use_metro_of() { # <checkout> <simulator> <the app's data container>
  local port
  if ! port=$(metro_port "$1"); then
    port=8081
    echo "No Metro serves $1, so the app asks port 8081, which can have other code. Start one: bash scripts/metro.sh" >&2
  fi
  xcrun simctl spawn "$2" defaults write "$3/Library/Preferences/dev.muxify.app" RCT_jsLocation "localhost:$port"
}
