import { tabId, type ClosedEntryId, type TabId } from '@/domain/window-tabs';
import { systemClock, type Clock, type Timer } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import type { HostStore } from '@/storage/store';
import { samePhoneTab, type PhoneTab, type PhoneTabKey } from '@/storage/records';
import { newRequestId } from '@/topics/request';

import { phoneTabKey, type LivePage, type LivePages } from './live-pages';
import { matchKey } from './match-key';
import { newClosedEntry, tabsWithEdits, type TabEdits } from './tab-edits';
import { isPageOf, type BrowserTab, type BrowserTabs } from './tabs';

/** The Tabs that a Host pushed last, by Window id. */
export interface PushedTabs {
  readonly windows: ReadonlyMap<string, BrowserTabs>;
  /** Clock milliseconds of the push. */
  readonly at: number;
}

export interface TabSyncOptions {
  pages: LivePages;
  /** What a Live Page shows now. */
  shows(page: number): { scrollY?: number; page: string; title: string; failed: boolean };
  store: Pick<HostStore, 'pageRecords' | 'rememberPhoneTab' | 'identifyPhoneTab' | 'forgetPhoneTab'>;
  edits(hostId: string): TabEdits;
  /** Null while the Host has no live Host Server, and always for one that takes no edits of its Tabs. */
  pushed(hostId: string): PushedTabs | null;
  /** Whether the Host can bring closed Tabs back. */
  reopens(hostId: string): boolean;
  clock?: Clock;
  say?: (line: string) => void;
}

/** An edit that the Host did not take, in the user's words. The screen that made it can be gone. */
export interface TabRefusal {
  readonly hostId: string;
  readonly title: string;
  readonly reason: string;
}

/** A Tab to close: the Window's Tab, the page that the phone has for it, or both. */
export interface TabToClose {
  readonly window: string;
  /** Null for a page that the Window does not have as a Tab yet. */
  readonly id: TabId | null;
  readonly phone: PhoneTabKey | null;
  readonly title: string;
}

/**
 * Keeps the pages that are loaded on the phone and the Tabs of their Windows
 * the same (ADR 0107): a page that a Window does not have becomes a Tab of it,
 * a page whose Tab is closed goes, and a link followed on the phone moves the
 * Tab.
 *
 * It compares, and keeps no list of work. So a page from before this rule, or
 * one that an app restart left unsent, needs no path of its own.
 */
export interface TabSync {
  /** Compares one Host. Call it when its push, its edits or the phone's records change. */
  compare(hostId: string): void;
  /** The page of a Live Page moved, or has a new title. */
  moved(page: number): void;
  openAgain(id: number): Promise<void>;
  /**
   * Closes the Tabs in one step, on the phone and on every client. Answers the
   * Undo that brings all of them back, or null when the Host cannot do that.
   */
  close(hostId: string, tabs: readonly TabToClose[]): (() => void) | null;
  onRefusal(listener: (refusal: TabRefusal) => void): () => void;
}

/** A page that redirects, or gets its title in parts, is one edit. */
const SETTLE_MS = 300;

export function createTabSync({ pages, shows, store, edits, pushed, reopens, clock = systemClock, say = () => {} }: TabSyncOptions): TabSync {
  /** The `open` edits on their way, with the id that each asks for. */
  const opening: { key: PhoneTabKey; id: TabId; closed: ClosedEntryId | null }[] = [];
  /** Not sent again: the Host would refuse them again. */
  let refused: readonly PhoneTabKey[] = [];
  /** When the Host answered an `open`: a push from before it cannot say that the Tab is gone. */
  const openedAt = new Map<TabId, number>();
  /** The page and the title that the Window last had from a Live Page, by the Live Page's id. */
  const told = new Map<number, { page: string; title: string }>();
  const reopening = new Set<number>();
  const settling = new Map<number, Timer>();
  const listeners = new Set<(refusal: TabRefusal) => void>();

  const same = (key: PhoneTabKey) => (each: { key: PhoneTabKey }) => samePhoneTab(each.key, key);
  const records = (hostId: string) => store.pageRecords()?.phoneTabs.filter((tab) => tab.hostId === hostId) ?? [];
  const failed = (what: string) => (error: unknown) => say(`could not ${what}: ${describeError(error)}`);

  function refuse(hostId: string, title: string, reason: string): void {
    say(`${title}: ${reason}`);
    for (const listener of [...listeners]) listener({ hostId, title, reason });
  }

  function tabsOf(hostId: string): PushedTabs | null {
    const now = pushed(hostId);
    return now && { ...now, windows: tabsWithEdits(now.windows, edits(hostId).state()) };
  }

  function identify(key: PhoneTabKey, id: TabId): void {
    const live = pages.find(pageKey(key));
    // One Tab has one page: the older page of the same Tab goes.
    for (const page of pages.all()) if (page.hostId === key.hostId && page.tab === id && page !== live) pages.close(page.id);
    if (live) pages.identify(live.id, id);
    store.identifyPhoneTab(key, id).catch(failed('keep the id of a Tab'));
  }

  function release(key: PhoneTabKey, remote = false): Promise<void> {
    const live = pages.find(pageKey(key));
    if (live) {
      if (remote) pages.hostClosed(live.id);
      else pages.close(live.id);
    }
    refused = refused.filter((each) => !samePhoneTab(each, key));
    return store.forgetPhoneTab(key).catch(failed(`forget the Phone Tab ${key.url}`));
  }

  function open(record: PhoneTab): void {
    const live = pages.find(pageKey(record));
    const now = live ? shows(live.id) : { page: record.page, title: record.title };
    const id = tabId(newRequestId());
    const entry: (typeof opening)[number] = { key: record, id, closed: null };
    opening.push(entry);
    if (live) told.set(live.id, { page: now.page, title: now.title });
    say(`opening ${now.page} as a Tab of ${record.window}`);
    edits(record.hostId).open(record.window, { id, url: now.page, title: now.title }).then(
      (there) => {
        openedAt.set(there, clock.now());
        opening.splice(opening.indexOf(entry), 1);
        // The Window had the page as another Tab, which the close did not name.
        if (entry.closed && there !== id) edits(record.hostId).close(record.window, [there], entry.closed).catch(failed('close a Tab'));
        else if (!entry.closed) identify(record, there);
      },
      (error: unknown) => {
        opening.splice(opening.indexOf(entry), 1);
        refused = [...refused, record];
        refuse(record.hostId, `Could not share ${now.page}`, `${describeError(error)} The page stays on this phone.`);
      },
    );
  }

  /** Sends what the phone did to the page. What another client did to the Tab stays. */
  function tell(page: LivePage, tab: BrowserTab): void {
    if (page.tab === null || page.closedOnHost) return;
    const now = shows(page.id);
    const last = told.get(page.id) ?? { page: page.start.page, title: '' };
    if (now.failed) {
      if (matchKey(tab.url) !== matchKey(last.page)) pages.restart(page.id, tab.url);
      return;
    }
    const send = edits(page.hostId);
    if (matchKey(now.page) !== matchKey(last.page)) {
      told.set(page.id, { page: now.page, title: now.title });
      if (matchKey(now.page) !== matchKey(tab.url)) send.navigate(page.window, page.tab, now.page, now.title).catch(failed('move a Tab'));
    } else if (now.title !== '' && now.title !== last.title) {
      told.set(page.id, { page: last.page, title: now.title });
      if (matchKey(now.page) === matchKey(tab.url) && now.title !== tab.title) {
        send.retitle(page.window, page.tab, tab.url, now.title).catch(failed('name a Tab'));
      }
    }
  }

  function tellAll(hostId: string, tabs: PushedTabs): void {
    for (const page of pages.all()) {
      if (page.hostId !== hostId || settling.has(page.id)) continue;
      const tab = webTab(tabs, page.window, page.tab);
      if (tab) tell(page, tab);
    }
  }

  return {
    async openAgain(id) {
      const page = pages.all().find((each) => each.id === id);
      if (!page?.closedOnHost || reopening.has(id)) return;
      reopening.add(id);
      try {
        const now = shows(id);
        const tab = await edits(page.hostId).open(page.window, { id: tabId(newRequestId()), url: now.page, title: now.title });
        openedAt.set(tab, clock.now());
        if (!pages.all().some((each) => each.id === id)) return;
        told.set(id, { page: now.page, title: now.title });
        pages.identify(id, tab);
        await store.rememberPhoneTab({
          ...phoneTabKey(page), id: tab, page: now.page, title: now.title, scrollY: now.scrollY ?? page.start.scrollY,
          at: new Date(clock.now()).toISOString(),
        }).catch(failed('remember the reopened Tab'));
      } finally {
        reopening.delete(id);
      }
    },
    compare(hostId) {
      const tabs = tabsOf(hostId);
      if (!tabs) return;
      for (const record of records(hostId)) {
        const list = tabs.windows.get(record.window);
        if (list?.kind !== 'pushed') continue;
        if (record.id === null) {
          if (opening.some((each) => !each.closed && samePhoneTab(each.key, record)) || refused.some((key) => samePhoneTab(key, record))) continue;
          const there = list.tabs.find((tab) => tab.id !== undefined && isPageOf(tab, record));
          if (there?.id) identify(record, there.id);
          else open(record);
          continue;
        }
        const live = pages.find(pageKey(record));
        if (list.tabs.some((tab) => tab.id === record.id)) {
          if (live && live.tab === null) pages.identify(live.id, record.id);
        } else if (tabs.at > Math.max(Date.parse(record.at), openedAt.get(record.id) ?? 0)) {
          say(`the Tab ${record.url} is closed`);
          void release(record, true);
        }
      }
      tellAll(hostId, tabs);
    },
    moved(id) {
      clock.cancel(settling.get(id) ?? null);
      settling.set(id, clock.after(SETTLE_MS, () => {
        settling.delete(id);
        const page = pages.all().find((each) => each.id === id);
        const tabs = page && tabsOf(page.hostId);
        const tab = tabs && webTab(tabs, page.window, page.tab);
        if (tab) tell(page, tab);
      }));
    },
    close(hostId, tabs) {
      const closes: { window: string; entry: ClosedEntryId }[] = [];
      const own: PhoneTab[] = [];
      for (const window of new Set(tabs.map((tab) => tab.window))) {
        const entry = newClosedEntry();
        const inWindow = tabs.filter((tab) => tab.window === window);
        const ids = inWindow.flatMap(({ id, phone }) => {
          const onItsWay = phone ? opening.find(same(phone)) : undefined;
          if (onItsWay) onItsWay.closed = entry;
          const known = id ?? phone?.id ?? onItsWay?.id;
          if (phone) {
            if (!known) own.push(...records(hostId).filter((record) => samePhoneTab(record, phone)));
            void release(phone);
          }
          return known ? [known] : [];
        });
        if (ids.length === 0) continue;
        closes.push({ window, entry });
        edits(hostId).close(window, ids, entry).catch((error: unknown) => refuse(hostId, `Could not close ${tabsNamed(inWindow)}`, describeError(error)));
      }
      if (closes.length > 0 && !reopens(hostId)) return null;
      return () => {
        for (const { window, entry } of closes) {
          // The Host has the page as another Tab, which the Undo came in time to keep.
          for (const each of opening) if (each.closed === entry) each.closed = null;
          edits(hostId).reopen(window, entry).catch((error: unknown) => refuse(hostId, `Could not bring back ${tabsNamed(tabs)}`, describeError(error)));
        }
        for (const record of own) store.rememberPhoneTab(record).catch(failed('bring back a Phone Tab'));
      };
    },
    onRefusal(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** One Tab by its title, and more by their number. */
export function tabsNamed(tabs: readonly { title: string }[]): string {
  return tabs.length === 1 ? tabs[0]!.title : `${tabs.length} Tabs`;
}

function pageKey({ id, hostId, owner, window, url }: PhoneTabKey) {
  return { tab: id, hostId, owner, window, url };
}

function webTab(tabs: PushedTabs, window: string, id: TabId | null): BrowserTab | undefined {
  const list = tabs.windows.get(window);
  return id !== null && list?.kind === 'pushed' ? list.tabs.find((tab) => tab.id === id) : undefined;
}

