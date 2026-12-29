import { systemClock, type Clock } from '@/lib/clock';
import type { TabId } from '@/domain/window-tabs';
import { samePhoneTab, type PhoneTabKey, type PlaceTab } from '@/storage/records';

/** What one Live Page is a page of: the key of its Phone Tab. */
export type PageKey = Omit<PhoneTabKey, 'id'> & { tab: TabId | null };

/** One Live Page: the page the phone loaded for one Phone Tab. */
export interface LivePage extends PageKey {
  id: number;
  closedOnHost: boolean;
  ownerGone: boolean;
  /** Where the page loads the first time: the link, or the page and offset it was left at. */
  start: Pick<PlaceTab, 'page' | 'scrollY'>;
  /** Clock milliseconds, which a Listing's receipt is compared with. */
  openedAt: number;
}

/** What the Host has, from one Listing. */
export interface ListedOwners {
  /** The ids of the open Topics. */
  topics: ReadonlySet<string>;
  /** The Sessions, live or Dormant on the Board. */
  sessions: ReadonlySet<string>;
  /**
   * The ids of the Windows of every live Session, or null when the Listing
   * does not say. Only a Listing that says can release the page of a Phone
   * Tab whose Window is gone.
   */
  windows: ReadonlySet<string> | null;
}

/**
 * The Live Pages of the app. A Web View shows one; the others wait, loaded,
 * with their forms, sign-ins and scroll as the user left them.
 *
 * Hiding a page is not here: the Web View that shows it goes away, and the
 * page waits. Only these release one: `close` (the user closed it), `prune`
 * (its owner or Window is gone from the Host) and `releaseHost` (the Host was
 * deleted).
 */
export interface LivePages {
  /** The page for this key, or null when there is none. */
  find(key: PageKey): LivePage | null;
  /** The page for this key, loaded from `start` when there is none. */
  open(key: PageKey, start: LivePage['start']): LivePage;
  /** The Window has the page's Tab as `tab`. The page stays loaded. */
  identify(id: number, tab: TabId): void;
  /** Loads the page's Tab again at `url`, in place of a page that did not load. */
  restart(id: number, url: string): void;
  /** The screen keeps a remotely closed Tab only while it shows that page. */
  show(id: number): () => void;
  hostClosed(id: number): void;
  close(id: number): void;
  /**
   * Releases the pages of the Host's owners that a Listing received at
   * `readAt` does not have, and the pages of Phone Tabs whose Window it does
   * not have. A page opened after that Listing waits for the next one: its
   * Topic or Window can be newer than the Listing.
   */
  prune(hostId: string, listed: ListedOwners, readAt: number): void;
  releaseHost(hostId: string): void;
  /** The same array until a page opens or is released. */
  all(): readonly LivePage[];
  /** Hears every change of `all()`. Answers the way to stop hearing. */
  subscribe(listener: () => void): () => void;
}

/** The page for this key among `pages`, or null. */
export function findLivePage(pages: readonly LivePage[], key: PageKey): LivePage | null {
  return pages.find((page) =>
    samePhoneTab(phoneTabKey(page), phoneTabKey(key))) ?? null;
}

/** The key of the page's Phone Tab. */
export function phoneTabKey({ tab, hostId, owner, window, url }: PageKey): PhoneTabKey {
  return { id: tab, hostId, owner, window, url };
}

export function createLivePages(clock: Clock = systemClock, say: (line: string) => void = () => {}): LivePages {
  let pages: readonly LivePage[] = [];
  let nextId = 1;
  const visible = new Set<number>();
  const listeners = new Set<() => void>();

  function keep(kept: readonly LivePage[], why: string): void {
    if (kept.length === pages.length && kept.every((page, i) => pages[i] === page)) return;
    for (const page of pages) if (!kept.some((next) => next.id === page.id)) say(`releasing the page of ${page.url} (${why})`);
    pages = kept;
    for (const listener of [...listeners]) listener();
  }

  function change(id: number, to: (page: LivePage) => LivePage): void {
    const next = pages.map((page) => (page.id === id ? to(page) : page));
    if (next.every((page, index) => page === pages[index])) return;
    pages = next;
    for (const listener of [...listeners]) listener();
  }

  return {
    find: (key) => findLivePage(pages, key),
    open(key, start) {
      const found = findLivePage(pages, key);
      if (found) return found;
      const page: LivePage = { ...key, id: nextId++, closedOnHost: false, ownerGone: false, start, openedAt: clock.now() };
      say(`a new page for ${key.url}`);
      pages = [...pages, page];
      for (const listener of [...listeners]) listener();
      return page;
    },
    identify(id, tab) {
      change(id, (page) => (page.tab === tab && !page.closedOnHost ? page : { ...page, tab, closedOnHost: false }));
    },
    restart(id, url) {
      change(id, (page) => {
        say(`loading ${url} in place of ${page.start.page}, which did not load`);
        return { ...page, id: nextId++, start: { page: url, scrollY: 0 }, openedAt: clock.now() };
      });
    },
    show(id) {
      visible.add(id);
      return () => {
        visible.delete(id);
        keep(pages.filter((page) => page.id !== id || !(page.closedOnHost || page.ownerGone)), 'left a closed Tab');
      };
    },
    hostClosed(id) {
      if (visible.has(id)) change(id, (page) => page.closedOnHost ? page : { ...page, closedOnHost: true });
      else keep(pages.filter((page) => page.id !== id), 'closed on the Host');
    },
    close(id) {
      keep(pages.filter((page) => page.id !== id), 'closed');
    },
    prune(hostId, listed, readAt) {
      const next: LivePage[] = [];
      for (const page of pages) {
        if (page.hostId !== hostId || page.openedAt >= readAt) {
          next.push(page);
          continue;
        }
        const found = page.owner.kind === 'topic'
          ? listed.topics.has(page.owner.topicId)
          : listed.sessions.has(page.owner.session);
        const ownerGone = !found || (listed.windows !== null && !listed.windows.has(page.window));
        if (ownerGone && !visible.has(page.id)) continue;
        next.push(page.ownerGone === ownerGone ? page : { ...page, ownerGone });
      }
      keep(next, 'its owner is gone from the Host');
    },
    releaseHost(hostId) {
      keep(pages.filter((page) => page.hostId !== hostId), 'its Host was deleted');
    },
    all: () => pages,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
