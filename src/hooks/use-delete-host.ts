import { useCallback } from 'react';
import { Alert } from 'react-native';

import { useLivePages } from '@/browser/live-pages-context';
import { deviceHostStore } from '@/storage/device-store';
import type { Host } from '@/storage/records';

/**
 * Asks before a Host is deleted, and deletes it on Delete: the record, its
 * credential when no other Host uses it, and its Web View pages. The Hosts
 * page and the Host form ask with the same words.
 */
export function useDeleteHost(): (host: Pick<Host, 'id' | 'displayName'>, after: { cancelled?: () => void; deleted?: () => void }) => void {
  const { pages: livePages } = useLivePages();
  return useCallback((host, { cancelled, deleted }) => {
    Alert.alert(`Delete ${host.displayName}?`, 'Its stored credential goes with it.', [
      { text: 'Cancel', style: 'cancel', onPress: cancelled },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await deviceHostStore().removeHost(host.id);
            livePages.releaseHost(host.id);
            deleted?.();
          })();
        },
      },
    ]);
  }, [livePages]);
}
