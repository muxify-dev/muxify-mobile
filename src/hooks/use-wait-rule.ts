import { useEffect, useState } from 'react';

import { WAIT_SHOWS_AFTER_MS } from '@/domain/screen-notice';
import { systemClock } from '@/lib/clock';

/**
 * Whether `working` has held for `WAIT_SHOWS_AFTER_MS` (the Wait rule of ADR 0060: a quick answer shows nothing) without a break. It is false
 * the moment `working` ends, and counts anew at the next start.
 */
export function useWaitRule(working: boolean): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!working) return undefined;
    const timer = systemClock.after(WAIT_SHOWS_AFTER_MS, () => setPast(true));
    return () => {
      systemClock.cancel(timer);
      setPast(false);
    };
  }, [working]);
  return working && past;
}
