import { useEffect, useState, useSyncExternalStore } from 'react';

import { statusBeganAt } from '@/chat/chat-rows';
import type { ConversationState } from '@/chat/conversation-store';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { followConversation, type ConversationFeedState } from '@/ssh/conversation-feed';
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

/**
 * What the phone held of each Pane's conversation when it last followed it,
 * for the process. The feed after it asks only for what came since, so a
 * Pane Swipe back or a switch of view costs no second copy of the Entries.
 */
const held = new Map<string, Held>();
const paneKey = (hostId: string, paneId: string) => `${hostId}\u0000${paneId}`;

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
 * Follows the Conversation Feed of one Pane while `active`: the Terminal
 * Screen has the focus and shows the Pane. The Terminal View follows it too,
 * with `watch` false, because the Host's `head` is how the screen learns that
 * an Agent runs in the Pane at all. `watch` is true only while the Chat View
 * shows the Pane (the Host holds a waiting hook for no one else).
 *
 * The Log gets decisions only (the feed's own lines), never an Entry's text.
 */
export function useConversation(hostId: string | undefined, paneId: string | null, options: { active: boolean; watch: boolean }): PaneConversation {
  const server = useHostServer(hostId);
  const key = hostId !== undefined && paneId !== null ? paneKey(hostId, paneId) : null;
  const [reported, setReported] = useState<{ key: string; feed: PaneConversation } | null>(null);
  const { active, watch } = options;

  useEffect(() => {
    if (!active || server === null || key === null || paneId === null) return;
    return followConversation(
      server,
      {
        target: { pane: paneId },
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
      (line) => say(`${paneId}: ${line}`),
    );
  }, [active, server, key, paneId, watch]);

  if (key !== null && reported?.key === key) return reported.feed;
  const kept = key === null ? undefined : held.get(key);
  return kept ? { kind: 'following', ...kept } : { kind: 'waiting' };
}

/** Whether the Pane's feed says an Agent runs in it. */
export function paneHasAgent(feed: PaneConversation): boolean {
  return feed.kind === 'following' && feed.conversation.agent !== null;
}
