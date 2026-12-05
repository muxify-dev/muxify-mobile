import { systemClock, type Clock } from '@/lib/clock';
import { sameOwner, type PlaceOwner, type PlaceTab } from '@/storage/records';

/**
 * What one Live Page is a page of. A Browser Tab belongs to its owner, a Topic
 * or a Session with no Topic, and the Host lists it. A Phone Tab belongs to
 * one Window of its owner, and the Host does not know it, so its key has the
 * Window's id as well.
 */
export interface PageKey {
  hostId: string;
  owner: PlaceOwner;
  /** The Host Tab's URL, or the link that a Phone Tab opened from. */
  url: string;
  /** The id of the Window of a Phone Tab, or null for a Browser Tab. */
  window: string | null;
}

/**
 * One Live Page: the page the phone loaded for one Browser Tab or one Phone
 * Tab. The `PageKey` is its key.
 */
export interface LivePage extends PageKey {
  id: number;
  /** Where the page loads the first time: the Tab, or the page and offset of a Place. */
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
 * page waits. Only these release one: `close` (the user closed it, or the
 * Host lists its Tab no more), `prune` (its owner is gone from the Host) and
 * `releaseHost` (the Host was deleted).
 */
export interface LivePages {
  /** The page for this key, or null when there is none. */
  find(key: PageKey): LivePage | null;
  /** The page for this key, loaded from `start` when there is none. */
  open(key: PageKey, start: LivePage['start']): LivePage;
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
    page.hostId === key.hostId && page.url === key.url && page.window === key.window && sameOwner(page.owner, key.owner)) ?? null;
}

export function createLivePages(clock: Clock = systemClock, say: (line: string) => void = () => {}): LivePages {
  let pages: readonly LivePage[] = [];
  let nextId = 1;
  const listeners = new Set<() => void>();

  function keep(kept: readonly LivePage[], why: string): void {
    if (kept.length === pages.length) return;
    for (const page of pages) if (!kept.includes(page)) say(`releasing the page of ${page.url} (${why})`);
    pages = kept;
    for (const listener of [...listeners]) listener();
  }

  return {
    find: (key) => findLivePage(pages, key),
    open(key, start) {
      const found = findLivePage(pages, key);
      if (found) return found;
      const page: LivePage = { ...key, id: nextId++, start, openedAt: clock.now() };
      say(`a new page for ${key.url}`);
      pages = [...pages, page];
      for (const listener of [...listeners]) listener();
      return page;
    },
    close(id) {
      keep(pages.filter((page) => page.id !== id), 'closed');
    },
    prune(hostId, listed, readAt) {
      keep(pages.filter((page) =>
        page.hostId !== hostId
        || page.openedAt >= readAt
        || (page.owner.kind === 'topic' ? listed.topics.has(page.owner.topicId) : listed.sessions.has(page.owner.session))
          && (page.window === null || listed.windows === null || listed.windows.has(page.window))),
      'its owner is gone from the Host');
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
