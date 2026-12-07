import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { chatViewChoices, otherView, type PaneView } from '@/chat/chat-view-choice';
import { systemClock } from '@/lib/clock';

import { paneHasAgent, useConversation, type ConversationHandle, type PaneConversation } from './use-conversation';

export interface PaneViewState extends Pick<ConversationHandle, 'server' | 'addOlder'> {
  feed: PaneConversation;
  /** The view the active Pane shows, or null when no Agent runs in it: it has no other view. */
  view: PaneView | null;
  /** Whether the Chat View shows the Pane. */
  chatShown: boolean;
  /**
   * Whether the screen waits to learn which view the Pane shows: it would open
   * in the Chat View if an Agent runs, and neither the Host's Topic nor the feed
   * has said yet. The screen shows neither view until it knows, for at most
   * `UNDECIDED_LIMIT_MS`.
   */
  undecided: boolean;
  /** Whether the feed has made `UNDECIDED_LIMIT_MS` without its first answer, in the view that the setting picks or not. */
  late: boolean;
  /** Shows the other view, as the Header icon, the Options toggle, the Grip action and ⇧⌘C do. */
  switchView(): void;
  choose(view: PaneView): void;
}

/**
 * How long a Pane waits for its feed's first answer while the screen is active.
 * After it, the Terminal View shows, so a slow or absent Host Server never
 * leaves the Pane blank.
 */
export const UNDECIDED_LIMIT_MS = 1000;

/**
 * The view of the active Pane: the Conversation Feed says whether an Agent
 * runs there, and until it answers, `agentKnown` does: the Host's Topic said
 * that an Agent runs in the Pane, so the Pane shows its view at once and the
 * Entries come after. The user's choice (or, with none, `fallback`, the view the
 * setting opens Agents in) says which view shows. The feed runs while the screen is `active`. It watches only once the
 * Chat View shows the Pane, so the first subscription of a Pane that the
 * Topic did not name is a plain `head`, and the subscription that watches
 * follows when the head has said that an Agent runs.
 */
export function usePaneView(
  hostId: string | undefined, paneId: string | null, active: boolean, fallback: PaneView, agentKnown = false,
): PaneViewState {
  // The choice is read through the store's snapshot, so that a switch re-renders this and nothing caches the old view.
  const choice = useSyncExternalStore(
    chatViewChoices.subscribe,
    () => (hostId !== undefined && paneId !== null ? chatViewChoices.viewOf(hostId, paneId, fallback) : null),
  );
  const watch = active && choice === 'chat';
  const target = useMemo(() => (paneId === null ? null : { pane: paneId }), [paneId]);
  const { feed, server, addOlder } = useConversation(hostId, target, { active, watch, agentKnown });
  const waiting = feed.kind === 'waiting' && paneId !== null;
  const hasAgent = paneHasAgent(feed) || (waiting && agentKnown);
  const view = hasAgent ? choice : null;
  const chatShown = view === 'chat';

  const paneKey = `${hostId}\u0000${paneId}`;
  const [lateFor, setLateFor] = useState<string | null>(null);
  useEffect(() => {
    if (!waiting || !active) return;
    const timer = systemClock.after(UNDECIDED_LIMIT_MS, () => setLateFor(paneKey));
    return () => systemClock.cancel(timer);
  }, [waiting, active, paneKey]);
  const late = waiting && lateFor === paneKey;
  const undecided = waiting && choice === 'chat' && !late && !agentKnown;

  const choose = useCallback((next: PaneView) => {
    if (hostId !== undefined && paneId !== null) chatViewChoices.choose(hostId, paneId, next);
  }, [hostId, paneId]);
  const switchView = useCallback(() => {
    if (view !== null) choose(otherView(view));
  }, [view, choose]);

  return { feed, server, addOlder, view, chatShown, undecided, late, switchView, choose };
}
