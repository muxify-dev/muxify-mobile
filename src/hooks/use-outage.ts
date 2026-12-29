import { useCallback, useSyncExternalStore } from 'react';

import { nextStageAt, outageOf, type Outage, type OutageWait } from '@/domain/outage';
import { systemClock, type Timer } from '@/lib/clock';

/** Subscribe only at stage boundaries. A screen that opens during a repair sees its current stage at once. */
export function useOutage(wait: OutageWait | null): Outage | null {
  const since = wait && !wait.refused ? wait.since : null;
  const subscribe = useCallback((changed: () => void) => {
    if (since === null) return () => {};
    let timer: Timer | null = null;
    const arm = () => {
      const elapsed = systemClock.now() - since;
      const next = nextStageAt(elapsed);
      if (next === null) return;
      timer = systemClock.after(next - elapsed, () => {
        arm();
        changed();
      });
    };
    arm();
    return () => systemClock.cancel(timer);
  }, [since]);
  const stage = useSyncExternalStore(subscribe, () => wait ? outageOf(wait, systemClock.now())?.stage ?? null : null);
  return wait && stage ? { hostId: wait.hostId, cause: wait.cause, since: wait.since, stage } : null;
}
