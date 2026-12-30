import type { Cover } from '@/domain/cover';
import type { TabId } from '@/domain/window-tabs';
import type { LastPlace, PlaceTab } from '@/storage/records';

import { reachability } from './tabs';

/**
 * The Web View of the Phone Tab a Place has on top, at the page and offset
 * where it was left. It stands in the Terminal Screen's place, right over the
 * Host Screen, so the user sees one move to the page and Back goes to the
 * Host Screen.
 */
export function placeTabRoute(tab: PlaceTab) {
  return {
    pathname: '/web-view',
    params: { url: tab.url, window: tab.window, page: tab.page, scrollY: String(tab.scrollY) },
  } as const;
}

/**
 * The Web View of a link that a tap opened in a Pane, as a Phone Tab of the
 * Pane's Window, or a Tab picked in the Title Sheet. It takes the Terminal
 * Screen's place. `at` is where a stored Phone Tab was left, which a new Live
 * Page loads and scrolls to.
 */
export function phoneTabRoute(url: string, window: string, { at, title, tab }: { at?: Pick<PlaceTab, 'page' | 'scrollY'>; title?: string; tab?: TabId | null } = {}) {
  return {
    pathname: '/web-view',
    params: { url, window, ...(tab ? { tab } : {}), ...(at ? { page: at.page, scrollY: String(at.scrollY) } : {}), ...(title ? { title } : {}) },
  } as const;
}

/**
 * The screen a cold start opens the Last Place on, over the Host Screen, from
 * the Tab its Place has (see placeOfLastPlace). A Place with a Tab opens its
 * Web View. No Surface mounts to size the Mac's Window when the user
 * sees only the page. Any other Place opens the Terminal Screen.
 */
export function coldStartRoute(last: LastPlace, tab: PlaceTab | null) {
  const opening = { hostId: last.hostId, session: last.session, ...(last.topicId ? { topicId: last.topicId } : {}), reconnect: '1' };
  if (!tab) return { pathname: '/terminal', params: opening } as const;
  const page = placeTabRoute(tab);
  return { pathname: page.pathname, params: { ...page.params, ...opening } } as const;
}

/** The saved page can be public even when the link that opened the Tab was Host-only. */
export function pageCover(page: string, cover: Cover): Cover {
  if (reachability(page) !== 'public') return cover;
  const failure = cover.kind === 'connection-screen' ? cover.failure
    : cover.kind === 'content' && cover.says.kind === 'failure' ? cover.says.failure : null;
  if (failure?.stop === 'key-changed') return { kind: 'content', says: { kind: 'failure', failure } };
  return { kind: 'none' };
}
