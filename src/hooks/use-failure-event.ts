import { useState } from 'react';

import { systemClock, type Clock } from '@/lib/clock';

/**
 * Derived: for a failure that state already holds (a read that failed). For one an action raises once, see `useRaisedNotices`.
 *
 * A failure that a screen holds with no time and no way to close it, as the
 * source of an Event: when the screen first saw this failure, and a ✕ that
 * closes it until another failure comes or it ends. A failure is another when
 * it is not the same value, so a read that fails again shows its Event again.
 */
export function useFailureEvent<F>(failure: F | null, clock: Clock = systemClock) {
  const [seen, setSeen] = useState({ failure, at: clock.now(), closed: false });
  if (seen.failure !== failure) setSeen({ failure, at: clock.now(), closed: false });
  return {
    at: seen.at,
    closed: seen.closed,
    close: () => setSeen((previous) => ({ ...previous, closed: true })),
  };
}
