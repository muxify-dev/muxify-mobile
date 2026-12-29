import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { systemClock } from '@/lib/clock';
import type { LiveListing } from '@/ssh/host-listing-feed';
import { deviceHostStore } from '@/storage/device-store';
import { appConnections } from '@/tmux/ssh-connection';

import type { Shown } from './host-topics';

/**
 * The Listing that the Host Server of the Host's Connection pushes, and where
 * that server stands, as it changes. It holds nothing: null while no
 * Connection has a Host Server.
 */
export function useLiveListing(hostId: string): LiveListing | null {
  const connections = appConnections();
  return useSyncExternalStore(
    useCallback((changed: () => void) => connections.subscribeListing((which) => {
      if (which === hostId) changed();
    }), [connections, hostId]),
    () => connections.listing(hostId),
  );
}

/**
 * Menus, Tabs and lists all use the same answer. A new Connection keeps
 * the previous push until its first answer. A new run starts from disk.
 */
export function useLastServed(hostId: string) {
  const live = useLiveListing(hostId);
  const [held, setHeld] = useState<{ hostId: string; last: Shown } | null>(null);
  const last = held?.hostId === hostId ? held.last : null;
  const received = live?.received ?? live?.previous;
  useEffect(() => {
    if (!hostId || received) return;
    let left = false;
    void deviceHostStore().listingFor(hostId).then((saved) => {
      if (left || saved === null) return;
      const doubt = { since: saved.at, asked: systemClock.now() };
      setHeld((had) => had?.hostId === hostId ? had : { hostId, last: { received: saved, doubt } });
    }, () => {});
    return () => { left = true; };
  }, [hostId, received]);
  if (received && (received !== last?.received || (live?.received && live.doubt !== last.doubt))) {
    setHeld({ hostId, last: { received, doubt: live?.doubt ?? null } });
  }
  return { live, last };
}
