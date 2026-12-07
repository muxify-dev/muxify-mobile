import { useState } from 'react';

import { systemClock, type Clock } from '@/lib/clock';

/** When `active` last turned true, so a Wait whose words change (Connecting, then Restoring) keeps one start. */
export function useSince(active: boolean, clock: Clock = systemClock): number {
  const [since, setSince] = useState(clock.now);
  const [was, setWas] = useState(active);
  if (active !== was) {
    setWas(active);
    if (active) setSince(clock.now());
  }
  return since;
}
