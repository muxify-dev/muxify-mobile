import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { AgentStart } from '@/chat/agent-start';
import { chatViewChoices, otherView, type PaneView } from '@/chat/chat-view-choice';
import { systemClock } from '@/lib/clock';
import { paneAgentIn, type PaneAgentAnswer } from '@/topics/environment';

import { useLiveListing } from '@/topics/last-served';
import { paneHasAgent, useConversation, type ConversationHandle, type PaneConversation } from './use-conversation';

export interface PaneViewState extends Pick<ConversationHandle, 'readEntries' | 'addOlder'> {
  feed: PaneConversation;
  /** The view the active Pane shows, or null when no Agent runs in it: it has no other view. */
  view: PaneView | null;
  /** Whether the Chat View shows the Pane. */
  chatShown: boolean;
  /** Set while the Pane's Agent has not reported yet: the Chat View says that it starts, with Send off. */
  start: AgentStart | null;
  /**
   * Whether the screen waits to learn which view the Pane shows: it would open
   * in the Chat View if an Agent runs, and neither the snapshot nor the feed
   * has said yet. Only a Host older than the snapshot's `agents` key leaves it
   * to the feed. The screen shows neither view until it knows, for at most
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
 * The view of the active Pane: the snapshot's `agents` says whether an Agent
 * runs there, for every Session, so the Pane shows its view at once and the
 * Entries come after. A Host older than that key leaves it to the Conversation
 * Feed's head, or to `topicNamesAgent`: the Host's Topic named an Agent in the
 * Pane. Where the snapshot names an Agent, the head still has the last
 * word: if it says that no Agent runs, the Terminal View shows. The user's
 * choice (or, with none, `fallback`, the view the setting opens Agents in) says
 * which view shows. The feed runs while the screen is `active`. It watches only
 * once the Chat View shows the Pane and an Agent is known there, so a Pane that
 * the snapshot does not name starts with a plain `head`, and the subscription
 * that watches follows when the head has said that an Agent runs.
 */
export function usePaneView(
  hostId: string | undefined, paneId: string | null, active: boolean, fallback: PaneView, topicNamesAgent = false,
): PaneViewState {
  const live = useLiveListing(hostId ?? '');
  const snapshot = live?.server.kind === 'live' ? live.received?.snapshot ?? null : null;
  const said = paneId === null ? UNSAID : paneAgentIn(snapshot, paneId);
  // An older Host's snapshot says nothing, but its Topic names the Panes where an Agent runs.
  const agentKnown = said.kind === 'agent' || (said.kind === 'unsaid' && topicNamesAgent);
  // The choice is read through the store's snapshot, so that a switch re-renders this and nothing caches the old view.
  const choice = useSyncExternalStore(
    chatViewChoices.subscribe,
    () => (hostId !== undefined && paneId !== null ? chatViewChoices.viewOf(hostId, paneId, fallback) : null),
  );
  const watch = active && choice === 'chat';
  const target = useMemo(() => (paneId === null ? null : { pane: paneId }), [paneId]);
  const { feed, readEntries, addOlder } = useConversation(hostId, target, { active, watch, agentKnown });
  const waiting = feed.kind === 'waiting' && paneId !== null;
  const hasAgent = paneHasAgent(feed) || (waiting && agentKnown);
  const start = startOf(feed, said);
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
  const undecided = waiting && choice === 'chat' && !late && said.kind === 'unsaid' && !topicNamesAgent;

  const choose = useCallback((next: PaneView) => {
    if (hostId !== undefined && paneId !== null) chatViewChoices.choose(hostId, paneId, next);
  }, [hostId, paneId]);
  const switchView = useCallback(() => {
    if (view !== null) choose(otherView(view));
  }, [view, choose]);

  return { feed, readEntries, addOlder, view, chatShown, start, undecided, late, switchView, choose };
}

const UNSAID: PaneAgentAnswer = { kind: 'unsaid' };

/**
 * The Agent's start, when it has not reported. The head, once it came, is
 * the newer word; before it, the snapshot's phase. Only the snapshot has `since`.
 */
function startOf(feed: PaneConversation, said: PaneAgentAnswer): AgentStart | null {
  const since = said.kind === 'agent' ? said.agent.since : null;
  if (feed.kind === 'following') {
    const { starting, agent } = feed.conversation;
    return starting && agent !== null ? { agent, since } : null;
  }
  return feed.kind === 'waiting' && said.kind === 'agent' && said.agent.phase === 'starting'
    ? { agent: said.agent.kind, since }
    : null;
}
