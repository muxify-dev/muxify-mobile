import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { freeze, type FrozenOrder, type SessionEntry } from '@/domain/session-order';

/**
 * The order that a list of Sessions keeps while it is `active` (ADR 0085):
 * settled by activity when the list comes on screen, when the app comes back
 * from the background and when `settles` goes up (a pull to refresh, Home back
 * from another screen), and kept as it is until then.
 * `entries` are the Sessions as the newest Listings give them, and `answered`
 * the Hosts that have answered. An inactive list has no order, so it settles
 * anew when it is active again.
 */
export function useFrozenOrder(entries: readonly SessionEntry[], answered: readonly string[], active: boolean, settles: number): FrozenOrder | null {
  const [held, setHeld] = useState<{ order: FrozenOrder | null; settles: number }>({ order: null, settles });
  const base = held.settles === settles ? held.order : null;
  const order = active ? freeze(base, entries, answered) : null;
  if (order !== held.order || held.settles !== settles) setHeld({ order, settles });

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setHeld((had) => ({ ...had, order: null }));
    });
    return () => subscription.remove();
  }, []);
  return order;
}
