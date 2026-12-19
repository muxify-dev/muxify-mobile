import { useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';

import { placeTabRoute } from '@/browser/place-tab-route';
import type { AttachedSession, RowActions, TopicRow } from '@/components/host-screen-row-view';
import { hostProblemWords } from '@/domain/cover';
import { hostHeaderState } from '@/domain/host-header';
import {
  cardOf,
  firstReadAnswered,
  hostScreen,
  hostScreenTabs,
  isAttachedRow,
  tabInView,
  type CardRow,
  type HostScreenInput,
  type HostScreenRow,
  type HostScreenTab,
  type OpenableRow,
} from '@/domain/host-screen';
import type { HostBoard } from '@/domain/one-list';
import { hostStatus, onCards, type HostStatus } from '@/domain/host-status';
import { nextRefresh, NO_REFRESH, type RefreshInput } from '@/domain/host-refresh';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { useAfterAnswer } from '@/hooks/use-after-answer';
import { useWaitRule } from '@/hooks/use-wait-rule';
import { useCardWrites } from '@/hooks/use-card-writes';
import { useHostEntry } from '@/hooks/use-host-entry';
import { useHostListing } from '@/hooks/use-host-listing';
import { useSessionActions, type SessionSheet } from '@/hooks/use-session-actions';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import { systemClock } from '@/lib/clock';
import type { Host as HostRecord, PlaceTab } from '@/storage/records';
import { useAttachHolder, useAttachState, useCurrentAttach } from '@/tmux/attach-context';
import type { BoardCard } from '@/topics/board-card';
import type { CardOrder } from '@/topics/act-on-card';
import { sortKeyed } from '@/topics/environment';
import { lastReceived, lastSnapshot } from '@/topics/host-topics';
import { topicSeedParam } from '@/topics/topic-detail';
import { fieldsParam } from '@/topics/topic-edit';

/**
 * What one Host tells Home's one list of the Board: its sections, whether its
 * Listing is live, and the actions of its rows. The Host's own screen state
 * (`useHostListing` and the writes) lives in the feed, and the list reads it
 * from here (ADR 0082).
 */
export interface HostFeedState {
  host: HostRecord;
  board: HostBoard;
  /** Whether the Host's first read ended, with Topics or with a refusal: the list shows nothing of a Host before it. */
  answered: boolean;
  /** How many times the Host has answered anew rows that the user saw as old (ADR 0083): each shows at once, as no order change of the Host. */
  refreshes: number;
  /** Whether the Host has a Host Problem: its rows dim. */
  problem: boolean;
  /** What the Host shows on its cards and in the status button, or null while it is live. Work shows only after the Wait rule. */
  status: HostStatus | null;
  retry: () => void;
  sessionsOnly: boolean;
  hasTopics: boolean;
  /** The row actions of this Host. `onToggle` is Home's, not the feed's. */
  actions: RowActions;
  attachedFor: (row: HostScreenRow) => AttachedSession | undefined;
  order: (card: BoardCard, order: CardOrder) => Promise<void>;
  /** Counts the writes of the user to this Host that ended done, for the Touch hold. */
  answeredWrites: number;
  notices: readonly ScreenNotice[];
  newSession: () => void;
  newTopic: () => void;
  markAllRead: () => void;
}

export interface HostFeedProps {
  host: HostRecord;
  /** The view of Home that the feed reads for (`tabInView`). */
  view: HostScreenTab;
  /** Whether the feed holds the Host's Connection. */
  held: boolean;
  onFeed: (state: HostFeedState) => void;
  /** Starts a move of a card of this Host, from its menu. */
  onMove: (hostId: string, card: BoardCard) => void;
}

/** The rows of the Board with the Bench and No Topic rows opened, which Home's list opens and closes for all Hosts at once. The Sessions view has no such row. */
const ALL_OPEN: ReadonlySet<OpenableRow> = new Set(['bench', 'no-topic']);

/**
 * One Host's reading for Home's one list: it draws nothing. It holds the Host's
 * Connection as the Host's section does, builds the rows that the Host
 * contributes, and wires their actions, and tells Home each time something
 * changes. A tap on a row of a Host that has a Host Problem tries the Host
 * again, and then opens the row when the Host answers.
 */
export const HostFeed = memo(function HostFeed({ host, view, held, onFeed, onMove }: HostFeedProps) {
  const router = useRouter();
  const hostId = host.id;
  const hostListing = useHostListing(hostId, held);
  const { sessionsOnly, topicWindows, problem, retry, retrying, trying, lastTry, listing, topics, freshness } = hostListing;

  const holder = useAttachHolder();
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);
  const attachedHere = attach && attach.hostId === hostId && attachState ? attachState : null;

  const words = problem === null ? null : hostProblemWords(problem, host.displayName);
  // The hooks above make a new object of the same fields in each render: one identity for each, so the rows are built again only when something they read changed.
  const stableTopics = useShallowStable(topics);
  const stableFreshness = useShallowStable(freshness);
  const stableWords = useShallowStable(words);
  const listingKey = lastReceived(topics) ?? ('sessions' in listing ? listing.sessions : null);
  const { board, answered } = useMemo(() => {
    const input: HostScreenInput = {
      tab: tabInView(view, hostScreenTabs(stableTopics)),
      listing,
      topics: stableTopics,
      problem: stableWords,
      freshness: stableFreshness,
      opened: ALL_OPEN,
    };
    const answered = firstReadAnswered(input);
    const snapshot = lastSnapshot(stableTopics);
    const board: HostBoard = {
      hostId,
      name: host.displayName,
      tab: input.tab,
      sections: answered ? hostScreen(input) : [],
      keyed: snapshot !== null && sortKeyed(snapshot),
      ...(snapshot?.unpinned.lineKey === undefined ? {} : { lineKey: snapshot.unpinned.lineKey }),
    };
    return { board, answered };
    // `listing` is read through `listingKey` and its phase and message: the feed builds the rows from those alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, view, host.displayName, stableTopics, stableFreshness, stableWords, listingKey, listing.phase, 'message' in listing ? listing.message : null]);

  const entered = useCallback((placeTab: PlaceTab | null) => {
    router.push(placeTab ? placeTabRoute(placeTab) : '/terminal');
  }, [router]);
  const hostEntry = useHostEntry(hostId, entered);
  const [answeredWrites, setAnsweredWrites] = useState(0);
  const writeAnswered = useCallback(() => setAnsweredWrites((count) => count + 1), []);
  const cardWrites = useCardWrites(hostId, undefined, writeAnswered);
  const sessionActions = useSessionActions(hostId, useCallback((sheet: SessionSheet) => router.push(sheet), [router]), writeAnswered);
  const disconnect = useCallback(() => void holder.disconnect(), [holder]);

  const afterAnswer = useAfterAnswer({ problem: problem !== null, retrying, answered: topics.kind === 'listed' || topics.kind === 'unavailable' || topics.kind === 'absent', failed: topics.kind === 'failed', retry });
  /** A tap on a row that opens something: at once, or once the Host answers, when it has a Host Problem. */
  const opening = <Args extends unknown[]>(open: (...args: Args) => void) =>
    (...args: Args) => afterAnswer.run(() => open(...args));

  const actions: RowActions = {
    onOpenSession: opening(hostEntry.openSession),
    onOpenTopic: opening((row: TopicRow) => hostEntry.openTopic(row.seed)),
    onOpenBoardSession: opening(hostEntry.openBoardSession),
    isBusy: (busy) => hostEntry.busyCard === busy || cardWrites.writing(busy) || sessionActions.writing(busy),
    isOpening: (name) => hostEntry.busySession === name,
    onSessionAction: sessionActions.act,
    onWake: (row, wake) => void cardWrites.order(cardOf(row), { kind: 'wake', wake }),
    onCardAction: (row, action) => void cardWrites.order(cardOf(row), { kind: 'action', action }),
    onMove: (row: CardRow) => onMove(hostId, cardOf(row)),
    onEditTopic: (row) => router.push({ pathname: '/topic-edit', params: { hostId, topicId: row.id,
      topic: fieldsParam({ title: row.label, note: row.note }) } }),
    // One add item for each kind of Host: New Window in… where the Host declares `topic-windows`, Add a Session… elsewhere (ADR 0070).
    ...(topicWindows
      ? { onNewWindowIn: (row: TopicRow) => router.push({ pathname: '/topic-add-session', params: { hostId, topicId: row.id, newWindow: '1', seed: topicSeedParam(row.seed) } }) }
      : { onAddSession: (row: TopicRow) => router.push({ pathname: '/topic-add-session', params: { hostId, topicId: row.id, seed: topicSeedParam(row.seed) } }) }),
    onSettle: (row) => cardWrites.askClose('settle', row),
    onForget: (row) => cardWrites.askClose('forget', row),
    onToggle: () => {},
    onRetry: retry,
  };

  const notices = noticesOf(...hostEntry.notices, ...cardWrites.notices, ...sessionActions.notices);
  const state = hostHeaderState({ listing, topics, freshness, problem: words, held, now: systemClock.now(), trying, address: host.address, lastTry });
  const status = useStatus(useShallowStable(hostStatus({ hostId, name: host.displayName, state, problem: problem !== null, topics })));
  // A Listing in doubt is an earlier one: a new Connection's first push settles it.
  const refreshes = useRefreshes({
    cached: topics.kind === 'listed' ? topics.doubt !== null : lastReceived(topics) !== null,
    listed: topics.kind === 'listed' && topics.doubt === null,
    // Only what the cards showed counts as seen: work shows in the bar alone, and the rows do not call it old.
    seenNotLive: onCards(status) !== undefined,
  });
  const hasTopics = !sessionsOnly && lastSnapshot(topics) !== null;

  // Tells Home after each render, with the newest of everything; Home's own render does not draw this component again, so the two do not loop.
  useEffect(() => {
    onFeed({
      host,
      board,
      answered,
      refreshes: refreshes.count,
      problem: problem !== null,
      status,
      retry,
      sessionsOnly,
      hasTopics,
      actions,
      attachedFor: (row) => (attachedHere !== null && isAttachedRow(row, attachedHere) ? { onDisconnect: disconnect } : undefined),
      order: cardWrites.order,
      answeredWrites,
      notices,
      newSession: () => router.push({ pathname: '/session-form', params: { hostId } }),
      newTopic: () => router.push({ pathname: '/new-topic', params: { hostId } }),
      markAllRead: () => void sessionActions.order({ kind: 'mark-all-read' }),
    });
  });
  return null;
});

/**
 * What the Host shows (ADR 0087). Work shows after the Wait rule of ADR 0060,
 * and until then the Host shows what it showed before, so a try on a lost Host
 * keeps its state, and a quick read shows nothing.
 */
function useStatus(raw: HostStatus | null): HostStatus | null {
  const [shown, setShown] = useState<HostStatus | null>(null);
  const workShows = useWaitRule(raw?.kind === 'working');
  const next = raw?.kind === 'working' && !workShows ? (shown?.kind === 'working' ? null : shown) : raw;
  if (next !== shown) setShown(next);
  return next;
}

/** The refresh rule of ADR 0083, kept as state that is set in the render that sees the change, so no ref is read in render. */
function useRefreshes(input: RefreshInput) {
  const [state, setState] = useState(NO_REFRESH);
  const next = nextRefresh(state, input);
  if (next !== state) setState(next);
  return next;
}
