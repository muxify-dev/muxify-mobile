import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { deviceHostStore } from '@/storage/device-store';
import type { Host, RecentSession } from '@/storage/records';
import { findEnabledHost } from '@/storage/records';

/** The saved Host and its Recent Sessions, read again each time the screen has the focus. */
export function useHostRecords(hostId: string) {
  const [host, setHost] = useState<Host | undefined>();
  const [recent, setRecent] = useState<RecentSession[]>([]);
  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const store = deviceHostStore();
        const records = await store.load();
        setHost(findEnabledHost(records, hostId));
        setRecent(await store.recentSessionsFor(hostId));
      })();
    }, [hostId]),
  );
  return { host, recent };
}
