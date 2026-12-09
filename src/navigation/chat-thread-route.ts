import type { Href } from 'expo-router';

import { phoneTabRoute } from '@/browser/place-tab-route';
import type { EntryThread } from '@/chat/conversation';
import type { HeaderTitle } from '@/components/terminal-header';
import type { ConversationTarget } from '@/ssh/conversation-feed';

/** The params of the `chat-thread` route, as strings in the URL. */
export interface ChatThreadParams {
  hostId: string;
  /**
   * The sub-agent's conversation id, its Agent kind, and the conversation id of the Pane's Agent, at every depth: the
   * Host finds a nested sub-agent from the Pane's conversation.
   */
  id: string;
  kind: string;
  parent: string;
  /** The Pane the thread belongs to: its feed carries the Host's list of sub-agents, which the thread's rows read. */
  pane?: string;
  /** What the sub-agent's row named it. */
  label: string;
  /** The Pane's Header title: a Topic's name with its Session, or a Session's name. */
  topic?: string;
  session?: string;
  /** The id of the Window of the Pane the thread was opened from: the Window that a link in the thread opens its Phone Tab for. */
  window?: string;
}

/**
 * The push of a sub-agent's chat from its thread row, in the Pane that `title`, a Pane's or a sub-agent's, names.
 * `parent` is the conversation id of the Pane's Agent, also from a sub-agent's chat.
 */
export function threadRoute({ hostId, thread, parent, pane, title, window }: {
  hostId: string;
  thread: EntryThread;
  parent: string;
  pane: string | null;
  title: HeaderTitle | null;
  window: string | null;
}): Href {
  const params: ChatThreadParams = {
    hostId,
    id: thread.id,
    kind: thread.kind,
    parent,
    label: thread.title || thread.kind,
    ...(pane === null ? {} : { pane }),
    ...(window === null ? {} : { window }),
    ...(title === null ? {} : { session: title.session }),
    ...(title === null || title.kind === 'session' || title.topic === null ? {} : { topic: title.topic }),
  };
  return { pathname: '/chat-thread', params: { ...params } };
}

/** The thread screen's route params, read at the boundary: null when a needed one is missing. */
export function readThreadParams(params: Partial<Record<keyof ChatThreadParams, string | string[]>>): {
  hostId: string;
  target: Extract<ConversationTarget, { thread: unknown }>;
  /** Null for a route from before it named its Pane. */
  pane: string | null;
  title: HeaderTitle | null;
  window: string | null;
} | null {
  const one = (value: string | string[] | undefined) => (typeof value === 'string' && value !== '' ? value : null);
  const hostId = one(params.hostId);
  const id = one(params.id);
  const kind = one(params.kind);
  const parent = one(params.parent);
  if (hostId === null || id === null || kind === null || parent === null) return null;
  const session = one(params.session);
  const title: HeaderTitle | null = session === null
    ? null
    : { kind: 'thread', name: one(params.label) ?? kind, topic: one(params.topic), session };
  return { hostId, target: { thread: { id, kind, parent } }, pane: one(params.pane), title, window: one(params.window) };
}

/**
 * A tap on a web link in a thread's chat: the Phone Tab of the Pane's Window,
 * with the screens that the same tap in the Terminal View leaves, the Host
 * Screen and the Web View over it. The thread and the Pane under it go. Back
 * from the page comes to the Host Screen, and the Phone Tab is in the Place.
 *
 * `dismissTo` pops to the Host Screen however deep the threads are, as a
 * thread can open a thread; `push` then puts the page over it.
 */
export function openThreadPhoneTab(
  router: { dismissTo: (href: Href) => void; push: (href: Href) => void },
  { hostId, window, url }: { hostId: string; window: string; url: string },
): void {
  router.dismissTo({ pathname: '/hosts/[id]', params: { id: hostId } });
  router.push(phoneTabRoute(url, window));
}
