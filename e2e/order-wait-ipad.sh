#!/bin/bash
# e2e: journey:order-wait
# e2e device: ipad
# e2e proves: `src/domain/order-wait.ts` `src/components/home-board.tsx`

[ -n "${MUXIFY_E2E_ROOT:-}" ] || exec bash "$(dirname "$0")/sandbox.sh" bash "$0" "$@"

exec bash "$(dirname "$0")/order-wait.sh" "$@"
