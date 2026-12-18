import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { placeTabRoute } from '@/browser/place-tab-route';
import { GroupedRow, GroupTitle, HostHeader } from '@/components/home-list-parts';
import { headerId, useSectionRows, type SectionRow } from '@/components/home-section-rows';
import {
  HostScreenRowView,
  MenuButton,
  type RowActions,
  type TopicRow,
} from '@/components/host-screen-row-view';
import type { Appearance } from '@/constants/app-theme';
import { hostProblemWords } from '@/domain/cover';
import { hostHeaderState } from '@/domain/host-header';
import {
  cardOf,
  isAttachedRow,
  type HostScreenRow,
  type HostScreenTab,
  type OpenableRow,
} from '@/domain/host-screen';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { useCardWrites } from '@/hooks/use-card-writes';
import { useAfterAnswer } from '@/hooks/use-after-answer';
import { useHostEntry } from '@/hooks/use-host-entry';
import { useHostListing } from '@/hooks/use-host-listing';
import { useSessionActions, type SessionSheet } from '@/hooks/use-session-actions';
import { useHeldRows } from '@/hooks/use-touch-hold';
import { systemClock } from '@/lib/clock';
import { toggled } from '@/lib/toggled';
import type { Host as HostRecord, PlaceTab } from '@/storage/records';
import { useAttachHolder, useAttachState, useCurrentAttach } from '@/tmux/attach-context';
import { movesBenchLine } from '@/topics/bench-line';
import type { BoardCard } from '@/topics/board-card';
import { lastSnapshot } from '@/topics/host-topics';
import type { CardAction } from '@/topics/topic-action';
import { topicSeedParam } from '@/topics/topic-detail';
import { fieldsParam } from '@/topics/topic-edit';

export interface HomeHostSectionProps {
  host: HostRecord;
  /** The view of the whole of Home. A Host with no Topics shows its Sessions in either. */
  view: HostScreenTab;
  collapsed: boolean;
  /**
   * Whether this section's rows go through Home's Touch hold: true for the view
   * on show, false for the one on its way in, whose rows are drawn as they come.
   */
  holding: boolean;
  onToggleCollapsed: () => void;
  palette: Appearance;
  /**
   * Tells Home what this Host's own actions say (a write that failed, a Session
   * that would not open), which Home's one NoticeLayer shows. Called on every
   * render, with notices that keep their identity while nothing changes.
   */
  onNotices: (hostId: string, notices: readonly ScreenNotice[]) => void;
}

/**
 * One Host's section of Home: its header and, while it is open, its rows as
 * direct children of Home's list. It reads the Host itself (`useHostListing`),
 * so each open section holds its Connection and dials it at once, and it
 * builds its rows with the Host Screen's domain and wires their actions as the
 * Host Screen does. This is a Host's section of the Sessions view: the Board of
 * all Hosts is one list (`HomeBoard`).
 *
 * A Host Problem keeps the last rows, dimmed, and a tap on one tries the Host
 * again and then opens the row when the Host answers.
 */
export function HomeHostSection({ host, view, collapsed, holding, onToggleCollapsed, palette, onNotices }: HomeHostSectionProps) {
  const router = useRouter();
  const hostId = host.id;
  const hostListing = useHostListing(hostId, !collapsed);
  const { sessionsOnly, topicWindows, problem, retry, retrying, trying, lastTry } = hostListing;

  const holder = useAttachHolder();
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);
  const attachedHere = attach && attach.hostId === hostId && attachState ? attachState : null;

  const [opened, setOpened] = useState<ReadonlySet<OpenableRow>>(new Set());

  const { listing, topics, freshness } = hostListing;
  const words = problem === null ? null : hostProblemWords(problem, host.displayName);
  const { newest } = useSectionRows({ hostId, view, collapsed, listing, topics, problem: words, freshness, opened });
  const entered = useCallback((placeTab: PlaceTab | null) => {
    router.push(placeTab ? placeTabRoute(placeTab) : '/terminal');
  }, [router]);
  const hostEntry = useHostEntry(hostId, entered);
  // Counts the writes of the user to this Host that ended done: the Listing that a write brought shows at once (ADR 0081).
  const [answeredWrites, setAnsweredWrites] = useState(0);
  const cardWrites = useCardWrites(hostId, undefined, useCallback(() => setAnsweredWrites((count) => count + 1), []));
  const sessionActions = useSessionActions(hostId, useCallback((sheet: SessionSheet) => router.push(sheet), [router]));
  const disconnect = useCallback(() => void holder.disconnect(), [holder]);

  const afterAnswer = useAfterAnswer({ problem: problem !== null, retrying, answered: topics.kind === 'listed' || topics.kind === 'unavailable' || topics.kind === 'absent', failed: topics.kind === 'failed', retry });
  /** A tap on a row that opens something: at once, or once the Host answers, when it has a Host Problem. */
  const opening = <Args extends unknown[]>(open: (...args: Args) => void) =>
    (...args: Args) => afterAnswer.run(() => open(...args));

  const newTopic = () => router.push({ pathname: '/new-topic', params: { hostId } });
  const toggleOpened = (row: OpenableRow) => setOpened((shown) => toggled(shown, row));
  const actFromMenu = (card: BoardCard, action: CardAction) => cardWrites.order(card, { kind: 'action', action });

  const actions: RowActions = {
    onOpenSession: opening(hostEntry.openSession),
    onOpenTopic: opening((row: TopicRow) => hostEntry.openTopic(row.seed)),
    onOpenBoardSession: opening(hostEntry.openBoardSession),
    isBusy: (busy) => hostEntry.busyCard === busy || cardWrites.writing(busy) || sessionActions.writing(busy),
    isOpening: (name) => hostEntry.busySession === name,
    onSessionAction: sessionActions.act,
    onWake: (row, wake) => void cardWrites.order(cardOf(row), { kind: 'wake', wake }),
    onCardAction: (row, action) => void actFromMenu(cardOf(row), action),
    movesBenchLine: (row) => {
      const snapshot = lastSnapshot(topics);
      return snapshot !== null && movesBenchLine(snapshot, cardOf(row));
    },
    onBenchLine: (row) => void cardWrites.order(cardOf(row), { kind: 'bench-line' }),
    onEditTopic: (row) => router.push({ pathname: '/topic-edit', params: { hostId, topicId: row.id,
      topic: fieldsParam({ title: row.label, note: row.note }) } }),
    // One add item for each kind of Host: New Window in… where the Host declares `topic-windows`, Add a Session… elsewhere (ADR 0070).
    ...(topicWindows
      ? { onNewWindowIn: (row: TopicRow) => router.push({ pathname: '/topic-add-session', params: { hostId, topicId: row.id, newWindow: '1', seed: topicSeedParam(row.seed) } }) }
      : { onAddSession: (row: TopicRow) => router.push({ pathname: '/topic-add-session', params: { hostId, topicId: row.id, seed: topicSeedParam(row.seed) } }) }),
    onSettle: (row) => cardWrites.askClose('settle', row),
    onForget: (row) => cardWrites.askClose('forget', row),
    onToggle: toggleOpened,
  };
  const notices = noticesOf(...hostEntry.notices, ...cardWrites.notices, ...sessionActions.notices);
  useEffect(() => {
    onNotices(hostId, notices);
  });
  useEffect(() => () => onNotices(hostId, []), [hostId, onNotices]);

  const renderRow = (row: HostScreenRow) => {
    const attached = attachedHere !== null && isAttachedRow(row, attachedHere) ? { onDisconnect: disconnect } : undefined;
    return <HostScreenRowView row={row} palette={palette} attached={attached} actions={actions} />;
  };

  // The rows come in the order that the Touch hold keeps on screen (ADR 0081), each with the newest content. The header is live.
  const items = useHeldRows(hostId, newest, { holding, scope: view, inputs: [collapsed, opened], answeredWrites })
    .filter((row): row is Extract<SectionRow, { kind: 'title' | 'row' }> => row.kind !== 'header');
  const state = hostHeaderState({ listing: hostListing.listing, topics: hostListing.topics, freshness: hostListing.freshness, problem: words, held: !collapsed, now: systemClock.now(), trying, address: host.address, lastTry });
  const hasTopics = !sessionsOnly && lastSnapshot(topics) !== null;

  return (
    <>
      <HostHeader
        headerId={headerId(hostId)}
        name={host.displayName}
        collapsed={collapsed}
        state={state}
        onToggle={onToggleCollapsed}
        onTryAgain={retry}
        palette={palette}
        options={
          <>
            <MenuButton label="New Session" icon="terminal" onPress={() => router.push({ pathname: '/session-form', params: { hostId } })} />
            {sessionsOnly ? null : <MenuButton label="New Topic" icon="folder.badge.plus" onPress={newTopic} />}
            {hasTopics ? <MenuButton label="Mark All as Read" icon="envelope.open" onPress={() => void sessionActions.order({ kind: 'mark-all-read' })} /> : null}
          </>
        }
      />
      {items.map((item) => item.kind === 'title' ? (
        <GroupTitle key={item.id} titleId={item.id} palette={palette}>{item.text}</GroupTitle>
      ) : (
        <GroupedRow key={item.id} rowId={item.id} place={item.place} gapBelow={item.gapBelow} palette={palette} dimmed={problem !== null}>
          {renderRow(item.row)}
        </GroupedRow>
      ))}
    </>
  );
}
