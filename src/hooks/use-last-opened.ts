import { useSyncExternalStore } from 'react';

import { useSettings } from '@/settings/settings-context';
import { deviceHostStore } from '@/storage/device-store';
import type { LastOpened } from '@/storage/records';

/**
 * The Last Opened for Home to mark, or null while Mark Last Opened is off. It
 * renders from the store's copy in memory, so Home has the mark in the render
 * that shows it again.
 */
export function useLastOpened(): LastOpened | null {
  const { settings } = useSettings();
  const store = deviceHostStore();
  const opened = useSyncExternalStore(store.subscribeLastOpened, store.lastOpened);
  return settings.markLastOpened ? opened : null;
}
