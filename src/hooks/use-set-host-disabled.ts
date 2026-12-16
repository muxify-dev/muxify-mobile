import { useCallback } from 'react';

import { useLivePages } from '@/browser/live-pages-context';
import { deviceHostStore } from '@/storage/device-store';
import { useAttachHolder } from '@/tmux/attach-context';
import { appConnections } from '@/tmux/ssh-connection';

/**
 * Turns a saved Host off or on. Off reaches every place that holds the Host:
 * the record first, so a read that starts after it sees the Host off, then the
 * Connections refuse it and close its own, the attached Session on it is
 * disconnected, and its Web View pages are released.
 */
export function useSetHostDisabled(): (hostId: string, disabled: boolean) => Promise<void> {
  const holder = useAttachHolder();
  const { pages } = useLivePages();
  return useCallback(async (hostId, disabled) => {
    await deviceHostStore().setHostDisabled(hostId, disabled);
    await appConnections().setHostOff(hostId, disabled);
    if (!disabled) return;
    await holder.disconnectHost(hostId);
    pages.releaseHost(hostId);
  }, [holder, pages]);
}
