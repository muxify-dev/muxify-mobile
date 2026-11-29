import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { chatViewChoices, otherView, type PaneView } from '@/chat/chat-view-choice';

import { agentKnownIn, paneHasAgent, useConversation, type ConversationHandle, type PaneConversation } from './use-conversation';

export interface PaneViewState extends Pick<ConversationHandle, 'server' | 'addOlder'> {
  feed: PaneConversation;
  /** The view the active Pane shows, or null when no Agent runs in it: it has no other view. */
  view: PaneView | null;
  /** Whether the Chat View shows the Pane. */
  chatShown: boolean;
  /** Shows the other view, as the Header icon, the Options toggle, the Grip action and ⇧⌘C do. */
  switchView(): void;
  choose(view: PaneView): void;
}

/**
 * The view of the active Pane: the Conversation Feed says whether an Agent
 * runs there, and the user's choice (or, with none, the Agent) says which view
 * shows. The feed runs while the screen is `active`. It watches only once the
 * Chat View shows the Pane, so the first subscription of a Pane is a plain
 * `head`, and the subscription that watches follows when the head has said
 * that an Agent runs.
 */
export function usePaneView(hostId: string | undefined, paneId: string | null, active: boolean): PaneViewState {
  // The choice is read through the store's snapshot, so that a switch re-renders this and nothing caches the old view.
  const choice = useSyncExternalStore(
    chatViewChoices.subscribe,
    () => (hostId !== undefined && paneId !== null ? chatViewChoices.viewOf(hostId, paneId, true) : null),
  );
  const watch = active && hostId !== undefined && paneId !== null && agentKnownIn(hostId, paneId) && choice === 'chat';
  const target = useMemo(() => (paneId === null ? null : { pane: paneId }), [paneId]);
  const { feed, server, addOlder } = useConversation(hostId, target, { active, watch });
  const hasAgent = paneHasAgent(feed);
  const view = hasAgent ? choice : null;
  const chatShown = view === 'chat';

  const choose = useCallback((next: PaneView) => {
    if (hostId !== undefined && paneId !== null) chatViewChoices.choose(hostId, paneId, next);
  }, [hostId, paneId]);
  const switchView = useCallback(() => {
    if (view !== null) choose(otherView(view));
  }, [view, choose]);

  return { feed, server, addOlder, view, chatShown, switchView, choose };
}
