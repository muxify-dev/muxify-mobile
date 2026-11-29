import type { Href } from 'expo-router';

import type { EntryThread } from '@/chat/conversation';
import type { HeaderTitle } from '@/components/terminal-header';
import type { ConversationTarget } from '@/ssh/conversation-feed';

/** The params of the `chat-thread` route, as strings in the URL. */
export interface ChatThreadParams {
  hostId: string;
  /** The sub-agent's conversation id, its Agent kind, and its parent's conversation id. */
  id: string;
  kind: string;
  parent: string;
  /** What the sub-agent's row named it. */
  label: string;
  /** The Pane's Header title: a Topic's name with its Session, or a Session's name. */
  topic?: string;
  session?: string;
}

/** The push of a sub-agent's chat, from its thread row in the Chat View of the Pane `title` names. */
export function threadRoute({ hostId, thread, parent, title }: {
  hostId: string;
  thread: EntryThread;
  parent: string;
  title: HeaderTitle | null;
}): Href {
  const params: ChatThreadParams = {
    hostId,
    id: thread.id,
    kind: thread.kind,
    parent,
    label: thread.title || thread.kind,
    ...(title === null ? {} : title.kind === 'topic' ? { topic: title.topic, session: title.session } : { session: title.session }),
  };
  return { pathname: '/chat-thread', params: { ...params } };
}

/** The thread screen's route params, read at the boundary: null when a needed one is missing. */
export function readThreadParams(params: Partial<Record<keyof ChatThreadParams, string | string[]>>): {
  hostId: string;
  target: Extract<ConversationTarget, { thread: unknown }>;
  label: string;
  title: HeaderTitle | null;
} | null {
  const one = (value: string | string[] | undefined) => (typeof value === 'string' && value !== '' ? value : null);
  const hostId = one(params.hostId);
  const id = one(params.id);
  const kind = one(params.kind);
  const parent = one(params.parent);
  if (hostId === null || id === null || kind === null || parent === null) return null;
  const label = `Sub-agent · ${one(params.label) ?? kind}`;
  const topic = one(params.topic);
  const session = one(params.session);
  const title: HeaderTitle | null = session === null
    ? null
    : topic === null
      ? { kind: 'session', session, program: label }
      : { kind: 'topic', topic, session, program: label };
  return { hostId, target: { thread: { id, kind, parent } }, label, title };
}
