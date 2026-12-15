import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { closePhoneTab } from '@/browser/close-phone-tab';
import { useLivePages } from '@/browser/live-pages-context';
import { deviceLog } from '@/diagnostics/device-log';
import type { PageTitles } from '@/domain/window-pages';
import { speakingAs } from '@/diagnostics/log';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import { sameOwner, type PhoneTab, type PlaceOwner } from '@/storage/records';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the phone knows of its own pages for one owner, which the Edge Drawer
 * and the Title Sheet list (ADR 0068): the owner's Phone Tabs, as the store
 * has them, and the titles the phone saw on this Host.
 *
 * It renders from the store's copy in memory, so a chooser lists a Phone Tab
 * in the render that opens it, and a page that the phone opens or closes while
 * a chooser is open changes its rows at once.
 */
export interface OpenPages {
  phoneTabs: readonly PhoneTab[];
  titles: PageTitles;
  /** Close Page for a Phone Tab. */
  close(tab: PhoneTab): void;
}

/** `owner` is the same object while it is the same owner, so the result is. */
export function useOpenPages(hostId: string | undefined, owner: PlaceOwner | null): OpenPages {
  const { pages } = useLivePages();
  const store = deviceHostStore();
  const records = useSyncExternalStore(store.subscribePageRecords, store.pageRecords);
  // The copy is there once the store read its file, which the app does
  // before any Attach. This read is only for a screen that came first.
  useEffect(() => {
    if (store.pageRecords() !== null) return;
    store.load().catch((error: unknown) => { say(`could not read the Phone Tabs: ${describeError(error)}`); });
  }, [store]);

  const close = useCallback((tab: PhoneTab) => { void closePhoneTab(pages, tab); }, [pages]);

  const phoneTabs = useMemo(
    () => (records && hostId && owner !== null
      ? records.phoneTabs.filter((tab) => tab.hostId === hostId && sameOwner(tab.owner, owner))
      : NO_TABS),
    [records, hostId, owner],
  );
  const titles = useMemo(
    (): PageTitles => (records && hostId
      ? new Map(records.pageTitles.filter((entry) => entry.hostId === hostId).map((entry) => [entry.key, entry.title]))
      : NO_TITLES),
    [records, hostId],
  );
  return useMemo(() => ({ phoneTabs, titles, close }), [phoneTabs, titles, close]);
}

const NO_TABS: readonly PhoneTab[] = [];
const NO_TITLES: PageTitles = new Map();
