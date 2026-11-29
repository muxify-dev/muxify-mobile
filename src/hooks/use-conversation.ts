import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import { statusBeganAt } from '@/chat/chat-rows';
import type { Entry } from '@/chat/conversation';
import type { ConversationState } from '@/chat/conversation-store';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { followConversation, type ConversationFeedState, type ConversationFollow, type ConversationTarget } from '@/ssh/conversation-feed';
import type { HostServer } from '@/ssh/host-server';
import { appConnections } from '@/tmux/ssh-connection';

const say = speakingAs(deviceLog(), 'chat');

/**
 * What a screen knows of a Pane's conversation: `waiting` until the Host says
 * anything. `statusSince` is when the Status began, as far as the phone can
 * tell: the moment it saw the Status change, or on first sight what the
 * Entries say.
 */
export type PaneConversation =
  | Exclude<ConversationFeedState, { kind: 'following' }>
  | { kind: 'following'; conversation: ConversationState; statusSince: number }
  | { kind: 'waiting' };

interface Held {
  conversation: ConversationState;
  statusSince: number;
}

/** A screen's follow of one conversation: what it holds, and the way to add older Entries to it. */
export interface ConversationHandle {
  feed: PaneConversation;
  /** The Host Server that the feed runs on, which the screen's own reads of Entries use. */
  server: HostServer | null;
  /** Puts older Entries of the conversation `id` in front of the held ones. */
  addOlder(id: string, entries: readonly Entry[]): void;
}

/**
 * What the phone held of each Pane's or thread's conversation when it last followed it,
 * for the process. The feed after it asks only for what came since, so a
 * Pane Swipe back or a switch of view costs no second copy of the Entries.
 */
const held = new Map<string, Held>();
const paneKey = (hostId: string, paneId: string) => `${hostId}\u0000${paneId}`;
const targetKey = (hostId: string, target: ConversationTarget) =>
  'pane' in target ? paneKey(hostId, target.pane) : `${hostId}\u0000thread\u0000${target.thread.id}`;

/** What `conversation` adds to what was held: the same Status of the same conversation keeps its time. */
function holdOf(previous: Held | undefined, conversation: ConversationState): Held {
  const now = Date.now();
  const sameStatus = previous !== undefined && previous.conversation.id === conversation.id && previous.conversation.status === conversation.status;
  if (sameStatus) return { conversation, statusSince: previous.statusSince };
  const sameConversation = previous !== undefined && previous.conversation.id === conversation.id;
  return { conversation, statusSince: sameConversation ? now : statusBeganAt(conversation, now) };
}

/** Whether the phone already knows an Agent runs in the Pane, from the head it held. */
export function agentKnownIn(hostId: string | undefined, paneId: string | null): boolean {
  if (hostId === undefined || paneId === null) return false;
  return (held.get(paneKey(hostId, paneId))?.conversation.agent ?? null) !== null;
}

/** The Host Server of the Host's open Connection. It changes when a Connection ends and a new one starts. */
function useHostServer(hostId: string | undefined): HostServer | null {
  return useSyncExternalStore(
    (changed) => appConnections().subscribeListing((id) => { if (id === hostId) changed(); }),
    () => (hostId === undefined ? null : appConnections().hostServer(hostId)),
  );
}

/**
 * Follows the Conversation Feed of one Pane, or of a sub-agent's thread, while
 * `active`: its screen has the focus and shows it. The Terminal View follows
 * its Pane too, with `watch` false, because the Host's `head` is how the
 * screen learns that an Agent runs in the Pane at all. `watch` is true only
 * while the Chat View shows the Pane (the Host holds a waiting hook for no one
 * else). A thread screen never watches: a sub-agent's Approval comes on its
 * Pane's feed.
 *
 * The Log gets decisions only (the feed's own lines), never an Entry's text.
 */
export function useConversation(
  hostId: string | undefined,
  target: ConversationTarget | null,
  options: { active: boolean; watch: boolean },
): ConversationHandle {
  const server = useHostServer(hostId);
  const key = hostId !== undefined && target !== null ? targetKey(hostId, target) : null;
  const [reported, setReported] = useState<{ key: string; feed: PaneConversation } | null>(null);
  const { active, watch } = options;
  const follow = useRef<ConversationFollow | null>(null);
  // The key names the target, so a new object for the same target follows nothing new.
  const latestTarget = useRef(target);
  useLayoutEffect(() => {
    latestTarget.current = target;
  });

  useEffect(() => {
    const followed = latestTarget.current;
    if (!active || server === null || key === null || followed === null) return;
    const name = 'pane' in followed ? followed.pane : `thread ${followed.thread.id}`;
    const mine = followConversation(
      server,
      {
        target: followed,
        watch,
        lifecycle: (listener) => appConnections().subscribeLifecycle(listener),
        resume: held.get(key)?.conversation,
      },
      (feed) => {
        if (feed.kind !== 'following') {
          setReported({ key, feed });
          return;
        }
        const next = holdOf(held.get(key), feed.conversation);
        held.set(key, next);
        setReported({ key, feed: { kind: 'following', ...next } });
      },
      (line) => say(`${name}: ${line}`),
    );
    follow.current = mine;
    return () => {
      follow.current = null;
      mine.stop();
    };
  }, [active, server, key, watch]);

  const addOlder = useCallback((id: string, entries: readonly Entry[]) => follow.current?.addOlder(id, entries), []);

  let feed: PaneConversation;
  if (key !== null && reported?.key === key) feed = reported.feed;
  else {
    const kept = key === null ? undefined : held.get(key);
    feed = kept ? { kind: 'following', ...kept } : { kind: 'waiting' };
  }
  return { feed, server, addOlder };
}

/** Whether the Pane's feed says an Agent runs in it. */
export function paneHasAgent(feed: PaneConversation): boolean {
  return feed.kind === 'following' && feed.conversation.agent !== null;
}
