import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Spacer, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, font, foregroundColor } from '@expo/ui/swift-ui/modifiers';

import { placeTabRoute } from '@/browser/place-tab-route';
import { CARD_GAP, GroupedRow, GroupTitle, groupPlace, HOST_GAP, HostHeader, type GroupPlace } from '@/components/home-list-parts';
import {
  HostScreenRowView,
  MenuButton,
  rowKey,
  type MoveRole,
  type RowActions,
  type TopicRow,
} from '@/components/host-screen-row-view';
import type { Appearance } from '@/constants/app-theme';
import { hostProblemWords } from '@/domain/cover';
import { hostHeaderState } from '@/domain/host-header';
import { movesRows } from '@/domain/touch-hold';
import {
  cardOf,
  cardTitle,
  firstReadAnswered,
  hostScreen,
  hostScreenTabs,
  isAttachedRow,
  tabOnShow,
  type CardRow,
  type HostScreenInput,
  type HostScreenRow,
  type HostScreenTab,
  type OpenableRow,
} from '@/domain/host-screen';
import { findCardRow, moveTargetLabel, moveTargets, type MoveTarget } from '@/domain/host-screen-move';
import { noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { useCardWrites } from '@/hooks/use-card-writes';
import { useHostEntry } from '@/hooks/use-host-entry';
import { useHostListing } from '@/hooks/use-host-listing';
import { useSessionActions, type SessionSheet } from '@/hooks/use-session-actions';
import { useTouchHold } from '@/hooks/use-touch-hold';
import { systemClock } from '@/lib/clock';
import { sameValue } from '@/lib/same-value';
import { toggled } from '@/lib/toggled';
import type { Host as HostRecord, PlaceTab } from '@/storage/records';
import { useAttachHolder, useAttachState, useCurrentAttach } from '@/tmux/attach-context';
import { movesBenchLine } from '@/topics/bench-line';
import type { BoardCard } from '@/topics/board-card';
import { lastSnapshot } from '@/topics/host-topics';
import type { CardAction } from '@/topics/topic-action';
import { topicSeedParam } from '@/topics/topic-detail';
import { fieldsParam } from '@/topics/topic-edit';
import type { Drop } from '@/topics/topic-drop';

export interface HomeHostSectionProps {
  host: HostRecord;
  /** The view of the whole of Home. A Host with no Topics shows its Sessions in either. */
  view: HostScreenTab;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  palette: Appearance;
  /**
   * Tells Home what this Host's own actions say (a write that failed, a Session
   * that would not open), which Home's one NoticeLayer shows. Called on every
   * render, with notices that keep their identity while nothing changes.
   */
  onNotices: (hostId: string, notices: readonly ScreenNotice[]) => void;
}

/** What of a Host's reading draws its rows, and what the touch hold keeps still. */
type Reading = Pick<HostScreenInput, 'listing' | 'topics' | 'freshness'>;

/** The id of a Host's header among Home's scroll targets. */
export const headerId = (hostId: string) => `${hostId}:header`;

/**
 * One direct child of Home's list: a group's title above its card, or one row
 * of a card, with the place it has in the card and the space under the card.
 */
type GroupItem =
  | { kind: 'title'; id: string; text: string }
  | { kind: 'row'; id: string; row: HostScreenRow; place: GroupPlace; gapBelow: number };

/**
 * The Board's groups as cards: one for each section, except that the No Topic
 * row joins the Bench row's card, which is then the last. A group's title goes
 * above its card, not in it.
 */
function groupItems(hostId: string, sections: ReturnType<typeof hostScreen>): GroupItem[] {
  const cards: (typeof sections)[] = [];
  sections.forEach((section, at) => {
    if (section.id === 'no-topic' && sections[at - 1]?.id === 'bench') cards[cards.length - 1]!.push(section);
    else cards.push([section]);
  });
  return cards.flatMap((card, cardAt) => {
    const title = card[0]!.title;
    const rows = card.flatMap((section) => section.rows.map((row, index) => ({ section, row, index })));
    const gapBelow = cardAt === cards.length - 1 ? HOST_GAP : CARD_GAP;
    return [
      ...(title === null ? [] : [{ kind: 'title', id: `${hostId}:title:${card[0]!.id}`, text: title } as const]),
      ...rows.map(({ row, index }, at) => ({
        kind: 'row',
        id: `${hostId}:${rowKey(row, index)}`,
        row,
        place: groupPlace(at, rows.length),
        gapBelow,
      }) as const),
    ];
  });
}

/**
 * One Host's section of Home: its header and, while it is open, its rows as
 * direct children of Home's list. It reads the Host itself (`useHostListing`),
 * so each open section holds its Connection and dials it at once, and it
 * builds its rows with the Host Screen's domain and wires their actions as the
 * Host Screen does. A move of a card offers targets only in this section.
 *
 * A Host Problem keeps the last rows, dimmed, and a tap on one tries the Host
 * again and then opens the row when the Host answers.
 */
export function HomeHostSection({ host, view, collapsed, onToggleCollapsed, palette, onNotices }: HomeHostSectionProps) {
  const router = useRouter();
  const hostId = host.id;
  const hostListing = useHostListing(hostId, !collapsed);
  const { sessionsOnly, topicWindows, problem, retry, retrying, trying, lastTry } = hostListing;

  const holder = useAttachHolder();
  const attach = useCurrentAttach();
  const attachState = useAttachState(attach);
  const attachedHere = attach && attach.hostId === hostId && attachState ? attachState : null;

  const [opened, setOpened] = useState<ReadonlySet<OpenableRow>>(new Set());
  /** The card the user moves: picked from its menu, until a target or Cancel is tapped. */
  const [moving, setMoving] = useState<BoardCard | null>(null);

  // What the rows draw comes through the touch hold: no row moves under a finger. The header keeps the live state.
  const live: Reading = { listing: hostListing.listing, topics: hostListing.topics, freshness: hostListing.freshness };
  const { listing, topics, freshness } = useTouchHold<Reading>(hostId, live, {
    same: sameValue,
    moves: (shown, latest) => movesRows(rowIds(shown), rowIds(latest)),
  });
  const rowInput = (reading: Reading): Omit<HostScreenInput, 'opened'> => ({
    tab: tabOnShow(view, hostScreenTabs(reading.topics)),
    problem: null,
    ...reading,
  });
  // A move opens the Bench: a card cannot go where the list hides it.
  const benchOpened = new Set([...opened, 'bench' as const]);
  /** The ids of the rows that a reading draws, in order: what the hold compares to see a row move. */
  const rowIds = (reading: Reading): string[] =>
    collapsed || !firstReadAnswered(reading)
      ? []
      : groupItems(hostId, hostScreen({ ...rowInput(reading), opened: moving === null ? opened : benchOpened })).map((item) => item.id);

  const words = problem === null ? null : hostProblemWords(problem, host.displayName);
  const input: Omit<HostScreenInput, 'opened'> = { ...rowInput({ listing, topics, freshness }), problem: words };
  const movingSections = moving === null ? [] : hostScreen({ ...input, opened: benchOpened });
  // A Listing pushed during the move can drop the picked card, and the move ends with it.
  const picked = moving === null ? undefined : findCardRow(movingSections, moving);
  const targets = picked === undefined ? null : moveTargets(movingSections, cardOf(picked));
  const sections = targets === null ? hostScreen({ ...input, opened }) : movingSections;
  const answered = firstReadAnswered(input);

  const entered = useCallback((placeTab: PlaceTab | null) => {
    router.push(placeTab ? placeTabRoute(placeTab) : '/terminal');
  }, [router]);
  const hostEntry = useHostEntry(hostId, entered);
  const cardWrites = useCardWrites(hostId);
  const sessionActions = useSessionActions(hostId, useCallback((sheet: SessionSheet) => router.push(sheet), [router]));
  const disconnect = useCallback(() => void holder.disconnect(), [holder]);

  const afterAnswer = useAfterAnswer({ problem: problem !== null, retrying, answered: topics.kind === 'listed' || topics.kind === 'unavailable' || topics.kind === 'absent', failed: topics.kind === 'failed', retry });
  /** A tap on a row that opens something: at once, or once the Host answers, when it has a Host Problem. */
  const opening = <Args extends unknown[]>(open: (...args: Args) => void) =>
    (...args: Args) => afterAnswer.run(() => open(...args));

  const newTopic = () => router.push({ pathname: '/new-topic', params: { hostId } });
  const toggleOpened = (row: OpenableRow) => setOpened((shown) => toggled(shown, row));
  const actFromMenu = (card: BoardCard, action: CardAction) => cardWrites.order(card, { kind: 'action', action });
  const dropOnHost = (card: BoardCard, drop: Drop) => cardWrites.order(card, { kind: 'drop', drop });
  const sendMove = (card: BoardCard, target: MoveTarget) => {
    setMoving(null);
    void (target.kind === 'drop' ? dropOnHost(card, target.drop) : actFromMenu(card, target.action));
  };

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
    onMove: (row: CardRow) => setMoving(cardOf(row)),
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
  // While a card moves, a tap does not leave the screen, and no row has a menu.
  const movingActions: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: toggleOpened };

  const moveRole = (row: HostScreenRow): MoveRole => {
    if (picked === undefined || targets === null) return { kind: 'none' };
    if (row === picked) return { kind: 'picked' };
    const target = targets.rows.get(row);
    return target === undefined
      ? { kind: 'none' }
      : {
          kind: 'target',
          label: moveTargetLabel(target),
          card: target.kind === 'order' ? cardTitle(picked) : undefined,
          onPress: () => sendMove(cardOf(picked), target),
        };
  };

  const notices = noticesOf(...hostEntry.notices, ...cardWrites.notices, ...sessionActions.notices);
  useEffect(() => {
    onNotices(hostId, notices);
  });
  useEffect(() => () => onNotices(hostId, []), [hostId, onNotices]);

  const renderRow = (row: HostScreenRow) => {
    if (targets !== null) return <HostScreenRowView row={row} palette={palette} actions={movingActions} move={moveRole(row)} />;
    const attached = attachedHere !== null && isAttachedRow(row, attachedHere) ? { onDisconnect: disconnect } : undefined;
    return <HostScreenRowView row={row} palette={palette} attached={attached} actions={actions} />;
  };

  const items = collapsed || !answered ? [] : groupItems(hostId, sections);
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
        accessory={picked === undefined ? undefined : (
          <>
            <Text modifiers={[font({ size: 13 }), foregroundColor(palette.secondaryLabel)]}>
              {`Moving ${cardTitle(picked)}`}
            </Text>
            <Spacer />
            <Button label="Cancel" onPress={() => setMoving(null)}
              modifiers={[buttonStyle('plain'), font({ size: 13, weight: 'semibold' }), foregroundColor(palette.controlAccent), accessibilityLabel('Cancel Move')]} />
          </>
        )}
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

/**
 * A tap on a row of a Host that has a Host Problem tries the Host again, and
 * runs the tap's work when the Host answers. It runs at once for a Host with
 * no problem. The wait ends without the work when the try ends in a problem or
 * a refusal.
 */
function useAfterAnswer({ problem, retrying, answered, failed, retry }: {
  problem: boolean;
  retrying: boolean;
  /** The Host's Topics are the Host's own again. */
  answered: boolean;
  failed: boolean;
  retry: () => void;
}) {
  const pending = useRef<(() => void) | null>(null);
  // Runs after each render, so it sees the render in which the Host answered or did not.
  useEffect(() => {
    const work = pending.current;
    if (work === null || retrying) return;
    if (!problem && answered) {
      pending.current = null;
      work();
    } else if (problem || failed) {
      pending.current = null;
    }
  });
  const run = (work: () => void) => {
    if (!problem) {
      work();
      return;
    }
    pending.current = work;
    retry();
  };
  return { run };
}
