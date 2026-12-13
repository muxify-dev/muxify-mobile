import { useCallback, useEffect, useMemo, useState } from 'react';

import { closePhoneTab } from '@/browser/close-phone-tab';
import { useLivePages } from '@/browser/live-pages-context';
import { deviceLog } from '@/diagnostics/device-log';
import type { PageTitles } from '@/domain/window-pages';
import { speakingAs } from '@/diagnostics/log';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import { samePhoneTab, sameOwner, type PhoneTab, type PlaceOwner } from '@/storage/records';

const say = speakingAs(deviceLog(), 'screen');

/**
 * What the phone knows of its own pages for one owner, which the Edge Drawer
 * and the Title Sheet list (ADR 0068): the owner's Phone Tabs, as the store
 * has them, and the titles the phone saw on this Host.
 *
 * Both are read again each time `revision` changes, which is when a chooser
 * opens, so a page opened or closed since shows.
 */
export interface OpenPages {
  phoneTabs: readonly PhoneTab[];
  titles: PageTitles;
  /** Close Page for a Phone Tab: the list is without it at once. */
  close(tab: PhoneTab): void;
}

/** `owner` is the same object while it is the same owner, so the result is. */
export function useOpenPages(hostId: string | undefined, owner: PlaceOwner | null, revision: number | null): OpenPages {
  const { pages } = useLivePages();
  const [stored, setStored] = useState<{ tabs: PhoneTab[]; titles: PageTitles }>(NOTHING);
  useEffect(() => {
    if (!hostId) return;
    let current = true;
    const store = deviceHostStore();
    Promise.all([store.phoneTabsFor(hostId), store.pageTitlesFor(hostId)]).then(
      ([tabs, titles]) => { if (current) setStored({ tabs, titles }); },
      (error: unknown) => { say(`could not read the Phone Tabs: ${describeError(error)}`); },
    );
    return () => { current = false; };
  }, [hostId, revision]);

  const close = useCallback((tab: PhoneTab) => {
    setStored((previous) => ({ ...previous, tabs: previous.tabs.filter((candidate) => !samePhoneTab(candidate, tab)) }));
    void closePhoneTab(pages, tab);
  }, [pages]);

  return useMemo(() => ({
    phoneTabs: hostId && owner !== null ? stored.tabs.filter((tab) => tab.hostId === hostId && sameOwner(tab.owner, owner)) : [],
    titles: stored.titles,
    close,
  }), [hostId, owner, stored, close]);
}

const NOTHING = { tabs: [], titles: new Map() };
