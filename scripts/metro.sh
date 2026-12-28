#!/bin/bash
#
# Starts the Metro of this checkout on the first free port from 8081, so that checkouts can run suites at the same time.
# Run it in a tmux pane of its own. When this checkout has a Metro already, it prints the port and starts none.
# e2e/sandbox.sh finds the port by itself and points the app at it.

set -euo pipefail
cd "$(dirname "$0")/.."
. e2e/lib/metro.sh

if port=$(metro_port .); then
  echo "Metro on port $port serves this checkout already."
  exit 0
fi
port=$(metro_free_port) || { echo "metro.sh: no free port in $METRO_PORTS" >&2; exit 1; }
exec npx expo start --port "$port"
