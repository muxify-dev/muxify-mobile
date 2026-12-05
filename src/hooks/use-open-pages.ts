import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { useLivePages } from '@/browser/live-pages-context';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import { sameOwner, type PhoneTab, type PlaceOwner } from '@/storage/records';

const say = speakingAs(deviceLog(), 'screen');

/**
 * The pages open on this phone for one owner, which the Edge Drawer and the
 * Title Sheet list ahead of the Mac's Browser Tabs (ADR 0056): the owner's
 * Phone Tabs, as the store has them, and the URLs of the Live Pages that it
 * holds of Mac Browser Tabs.
 *
 * The Phone Tabs are read again each time `revision` changes, which is when a
 * chooser opens, so a page opened or closed since shows. The Live Pages
 * change under it, so Close Page moves a Mac Tab back down with no read.
 */
export interface OpenPages {
  phoneTabs: readonly PhoneTab[];
  /** The URLs of the owner's Live Pages of Mac Browser Tabs. */
  liveUrls: ReadonlySet<string>;
}

/** `owner` is the same object while it is the same owner, so the result is. */
export function useOpenPages(hostId: string | undefined, owner: PlaceOwner | null, revision: number | null): OpenPages {
  const { pages } = useLivePages();
  const live = useSyncExternalStore(pages.subscribe, pages.all);
  const [stored, setStored] = useState<PhoneTab[]>([]);
  useEffect(() => {
    if (!hostId) return;
    let current = true;
    deviceHostStore().phoneTabsFor(hostId).then(
      (tabs) => { if (current) setStored(tabs); },
      (error: unknown) => { say(`could not read the Phone Tabs: ${describeError(error)}`); },
    );
    return () => { current = false; };
  }, [hostId, revision]);

  return useMemo(() => {
    if (!hostId || owner === null) return NO_PAGES;
    return {
      phoneTabs: stored.filter((tab) => tab.hostId === hostId && sameOwner(tab.owner, owner)),
      liveUrls: new Set(live.filter((page) =>
        page.hostId === hostId && page.window === null && sameOwner(page.owner, owner)).map((page) => page.url)),
    };
  }, [hostId, owner, stored, live]);
}

const NO_PAGES: OpenPages = { phoneTabs: [], liveUrls: new Set() };
