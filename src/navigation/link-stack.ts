import type { LastPlace, PlaceTab } from '@/storage/records';
import type { Attach } from '@/tmux/attach';

/**
 * The screens under a place that a link opened: Home, and then the screens the
 * user was on. Back goes through them one at a time. See ADR 0118.
 */

/** A place the user left by a link: the Session, and the page when the Web View showed it. */
export interface LeftPlace extends LastPlace {
  /** What the user calls it: the page's title, the Topic's or the Session's name. */
  name: string;
  tab: PlaceTab | null;
}

export type StackRoute = { key?: string; name: string; params?: object };

/** Screens that show a Session through the one Attach, so only one of them can be in the stack. */
const PLACES = new Set(['terminal', 'web-view']);
/** Screens that stay in the stack as they are. A sheet is not one: a link closes it. */
const KEPT = new Set(['return-to', 'chat-thread', 'settings', 'hosts', 'quick-actions', 'grip-actions', 'keyboard-shortcuts', 'chooser-lists', 'link-faults', 'logs', 'log']);

/**
 * The routes with the last one over Home and the screens that can stay under
 * it. The same array when nothing has to go.
 */
export function overHome(routes: readonly StackRoute[]): readonly StackRoute[] {
  const top = routes.at(-1);
  if (!top) return routes;
  const under = routes.slice(1, -1);
  if (routes.length > 1 && routes[0]!.name === 'index' && under.every((route) => KEPT.has(route.name))) return routes;
  const home = routes.find((route) => route.name === 'index') ?? { name: 'index' };
  return [home, ...routes.slice(0, -1).filter((route) => KEPT.has(route.name)), top];
}

/** The place on screen now, or null when no Session is attached. `tab` is the page the Web View shows. */
export function placeOf(attach: Attach | null, tab: PlaceTab | null, pageTitle: string): LeftPlace | null {
  if (!attach) return null;
  const { sessionName, topic } = attach.state();
  const topicName = topic && (topic.view.kind === 'shown' ? topic.view.topic : topic.view.last)?.label;
  return { hostId: attach.hostId, session: sessionName, topicId: topic?.id ?? null, tab,
    name: tab ? pageTitle || tab.page : topicName ?? sessionName };
}

/**
 * The stack after a link: `opened` in the place of the link's own route, the
 * last of `routes`, and a `return-to` in the place of the screen that showed
 * `left`. That screen cannot stay, because the Attach goes to the new Session.
 */
export function stackAfterLink(routes: readonly StackRoute[], left: LeftPlace | null, opened: StackRoute & { params: LastPlace }): StackRoute[] {
  const same = left !== null && left.tab === null && left.hostId === opened.params.hostId && left.session === opened.params.session;
  const onScreen = routes.slice(0, -1).findLast((route) => PLACES.has(route.name));
  const under = routes.slice(0, -1).flatMap((route): StackRoute[] => {
    if (!PLACES.has(route.name)) return [route];
    return left && !same && route === onScreen ? [{ name: 'return-to', params: returnParams(left) }] : [];
  });
  return [...overHome([...under, opened])];
}

export type ReturnParams = { hostId: string; session: string; topicId: string; name: string; url?: string; page?: string; window?: string; scrollY?: string };

function returnParams({ hostId, session, topicId, name, tab }: LeftPlace): ReturnParams {
  return { hostId, session, topicId: topicId ?? '', name,
    ...(tab ? { url: tab.url, page: tab.page, window: tab.window, scrollY: String(tab.scrollY) } : {}) };
}

export function readReturn(params: Partial<ReturnParams>): LeftPlace {
  const { hostId = '', session = '', topicId, name = '', url, page, window, scrollY } = params;
  return { hostId, session, topicId: topicId || null, name,
    tab: url && page && window ? { url, page, window, scrollY: Number(scrollY) || 0 } : null };
}

/** Whether the Attach is at the place already, so that going back needs no visit to the Host. */
export function isAt(attach: Attach | null, place: LastPlace): boolean {
  if (attach?.hostId !== place.hostId) return false;
  const { sessionName, topic } = attach.state();
  return sessionName === place.session && (topic?.id ?? null) === place.topicId;
}

/** The longest name that fits beside the title of an iPhone's bar. iOS writes "Back" for a longer one. */
const NAME_ROOM = 10;

/**
 * The words beside the chevron of a place: where Back goes, when that is not
 * Home. Null over Home, where the chevron stands alone.
 */
export function backName(under: StackRoute | undefined): string | null {
  if (!under || under.name === 'index') return null;
  const params = (under.params ?? {}) as Partial<ReturnParams> & { label?: string };
  const fits = (name: string | undefined, kind: string) => (name && name.length <= NAME_ROOM ? name : kind);
  switch (under.name) {
    case 'return-to':
      return fits(params.name, params.url ? 'Page' : params.topicId ? 'Topic' : 'Session');
    case 'web-view':
      return 'Page';
    case 'terminal':
      return 'Session';
    case 'chat-thread':
      return fits(params.label, 'Chat');
    default:
      return 'Settings';
  }
}
