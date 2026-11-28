import { useEffect, useState, useSyncExternalStore } from 'react';

import type { ConversationState } from '@/chat/conversation-store';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { followConversation, type ConversationFeedState } from '@/ssh/conversation-feed';
import type { HostServer } from '@/ssh/host-server';
import { appConnections } from '@/tmux/ssh-connection';

const say = speakingAs(deviceLog(), 'chat');

/** What a screen knows of a Pane's conversation: `waiting` until the Host says anything. */
export type PaneConversation = ConversationFeedState | { kind: 'waiting' };

/**
 * What the phone held of each Pane's conversation when it last followed it,
 * for the process. The feed after it asks only for what came since, so a
 * Pane Swipe back or a switch of view costs no second copy of the Entries.
 */
const held = new Map<string, ConversationState>();
const paneKey = (hostId: string, paneId: string) => `${hostId}\u0000${paneId}`;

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
  const [reported, setReported] = useState<{ key: string; feed: ConversationFeedState } | null>(null);
  const { active, watch } = options;

  useEffect(() => {
    if (!active || server === null || key === null || paneId === null) return;
    return followConversation(
      server,
      {
        target: { pane: paneId },
        watch,
        lifecycle: (listener) => appConnections().subscribeLifecycle(listener),
        resume: held.get(key),
      },
      (feed) => {
        if (feed.kind === 'following') held.set(key, feed.conversation);
        setReported({ key, feed });
      },
      (line) => say(`${paneId}: ${line}`),
    );
  }, [active, server, key, paneId, watch]);

  if (key !== null && reported?.key === key) return reported.feed;
  const kept = key === null ? undefined : held.get(key);
  return kept ? { kind: 'following', conversation: kept } : { kind: 'waiting' };
}

/** Whether the Pane's feed says an Agent runs in it. */
export function paneHasAgent(feed: PaneConversation): boolean {
  return feed.kind === 'following' && feed.conversation.agent !== null;
}
