import { useCallback, useEffect, useMemo, useState } from 'react';

import { GroupedRow, GroupTitle } from '@/components/home-list-parts';
import { HostsMenu } from '@/components/home-hosts-menu';
import { listItems } from '@/components/home-list-items';
import { drawnSections } from '@/components/home-drawn-sections';
import { HostFeed, type HostFeedState } from '@/components/home-host-feed';
import { HostScreenRowView, type MoveRole, type RowActions } from '@/components/host-screen-row-view';
import type { Appearance } from '@/constants/app-theme';
import type { HostNaming } from '@/domain/host-mark';
import { lastOpenedRow } from '@/domain/last-opened';
import { onCards } from '@/domain/host-status';
import { cardTitle, type HostScreenRow, type OpenableRow } from '@/domain/host-screen';
import { findCardRow, moveTargetLabel, moveTargets, type HostPlace, type MoveTarget } from '@/domain/host-screen-move';
import { noTopicEntries, oneList, type HostBoard, type OneListSection } from '@/domain/one-list';
import type { FrozenOrder } from '@/domain/session-order';
import { useFrozenOrder } from '@/hooks/use-frozen-order';
import type { Frame } from '@/domain/viewport-probe';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { ScreenNotice } from '@/domain/screen-notice';
import { useHeldList, useViewport, useWaiting } from '@/hooks/use-touch-hold';
import { useAnsweredBoards } from '@/hooks/use-answered-boards';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import { toggled } from '@/lib/toggled';
import type { Host as HostRecord, LastOpened } from '@/storage/records';
import type { BoardCard } from '@/topics/board-card';
import type { SectionRow } from '@/components/home-section-rows';

const say = speakingAs(deviceLog(), 'touch-hold');

/** The id of the one list among the Touch hold's: its rows are all the Hosts' rows together. */
export const ONE_LIST_ID = 'one-list';

export interface HomeBoardProps {
  hosts: readonly HostRecord[];
  /** Hosts that are hidden on Home: the ⋯ menu shows each again. */
  hiddenHosts: readonly HostRecord[];
  /** How each shown Host is named on its rows, or null when only one Host is on and Home names none (ADR 0086). */
  namings: ReadonlyMap<string, HostNaming> | null;
  /** The card to mark, or null while Mark Last Opened is off (ADR 0115). */
  lastOpened: LastOpened | null;
  palette: Appearance;
  /** Whether this list is the view on show. False for the one on its way in: its rows are drawn as they come, and it has no ⋯ menu. */
  holding: boolean;
  /** The Host to scroll to the first card of, from Go Home. */
  toHost: string | undefined;
  /** Goes up when the order settles anew: a pull to refresh, or Home back from another screen. The Sessions of the open No Topic row settle by activity again. */
  settles: number;
  /** Says a scroll to `toHost` was made, or that there is none to make. */
  onScrolled: (rowId: string | null) => void;
  onNotices: (hostId: string, notices: readonly ScreenNotice[]) => void;
  onHide: (hostId: string, hidden: boolean) => void;
  /** Tells which card the user moves, for the bar's title, or null when none: the bar says it, as no row of the list does (ADR 0087). */
  onMoving: (title: string | null) => void;
}

/**
 * Home's Board as one list (ADR 0082): the Pinned cards of every Host, then the
 * cards above each Host's Bench line, then the Bench row, then No Topic, with
 * no Host headers. Each Host's rows come from its feed; the list sorts them by
 * their keys (`oneList`), draws them through the Touch hold, and moves a card
 * next to any card in its group, through the card's own Host.
 *
 * The list has no row of its own for a Host's state or for a move: a Host that
 * is not live shows it on its cards and below Hosts, and a move
 * says its card in the bar's title, with its Cancel (ADR 0087).
 */
export function HomeBoard({ hosts, hiddenHosts, namings, lastOpened, palette, holding, toHost, settles, onScrolled, onNotices, onHide, onMoving }: HomeBoardProps) {
  const [feeds, setFeeds] = useState<Readonly<Record<string, HostFeedState>>>({});
  const [opened, setOpened] = useState<ReadonlySet<OpenableRow>>(new Set());
  /** The card the user moves: picked from its menu, until a target or Cancel is tapped. */
  const [moving, setMoving] = useState<{ hostId: string; card: BoardCard } | null>(null);
  const onFeed = useCallback((state: HostFeedState) => setFeeds((had) => (had[state.host.id] === state ? had : { ...had, [state.host.id]: state })), []);
  const onMove = useCallback((hostId: string, card: BoardCard) => setMoving({ hostId, card }), []);

  const live = hosts.flatMap((host) => feeds[host.id] ?? []);
  const boards = useShallowStable(live.map((feed) => feed.board));
  const counts = live.map((feed) => ({ hostId: feed.host.id, writes: feed.answeredWrites, refreshes: feed.refreshes }));

  useEffect(() => {
    for (const feed of live) onNotices(feed.host.id, feed.notices);
  });
  useEffect(() => () => {
    for (const host of hosts) onNotices(host.id, []);
    // Only a Host that leaves Home or the list that unmounts: `hosts` as it was in the last render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hosts.map((host) => host.id).join()]);

  const hostIds = useShallowStable(hosts.map((host) => host.id));
  // The Sessions of an open No Topic row settle by activity when it opens, and stay in that order (ADR 0085).
  const noTopicOrder = useFrozenOrder(
    useMemo(() => noTopicEntries(boards), [boards]),
    live.filter((feed) => feed.answered).map((feed) => feed.host.id),
    opened.has('no-topic'),
    settles,
  );
  // A move opens the Bench: a card cannot go where the list hides it.
  const layout = useMemo(() => layoutOf(hostIds, moving === null ? opened : new Set<OpenableRow>([...opened, 'bench']), noTopicOrder), [hostIds, opened, moving, noTopicOrder]);
  const units = useAnsweredBoards(live);
  const places = useMemo(() => new Map<string, HostPlace>(boards.map((board) => [board.hostId, { keyed: board.keyed, lineKey: board.lineKey }])), [boards]);
  const sections = useMemo(() => layout(units).sections, [layout, units]);
  // A Listing pushed during the move can drop the picked card, and the move ends with it.
  const newestPicked = moving === null ? undefined : findCardRow(sections, moving.hostId, moving.card);
  const movingTitle = newestPicked === undefined ? null : cardTitle(newestPicked.row);
  const build = useMemo(() => (listed: ReadonlyMap<string, HostBoard>): SectionRow[] => layout(listed).items, [layout]);
  // The rows come in the order that the Touch hold keeps on screen (ADR 0081), each with the newest content.
  // Hiding or showing a Host, a collapse and the Bench that a move opens are the user's own choices: they show at once, and no Host's waiting change comes with them.
  const newest = useMemo(() => build(units), [build, units]);
  const held = useHeldList(ONE_LIST_ID, units, build, { holding, scope: 'board', newest, inputs: [], counts });
  // The targets come from the rows that the user sees, with the keys of those rows: a card lands between the two rows drawn around its target, whatever waits behind the pill.
  const { picked, pickedId, targetOf } = useMemo(() => {
    const { sections: drawn, idOf } = drawnSections(held);
    const picked = moving === null || movingTitle === null ? undefined : findCardRow(drawn, moving.hostId, moving.card);
    const targets = picked === undefined || moving === null ? null : moveTargets(drawn, moving, places);
    const targetOf = new Map<string, MoveTarget>();
    for (const [listed, target] of targets?.rows ?? []) {
      const id = idOf.get(listed);
      if (id !== undefined) targetOf.set(id, target);
    }
    return { picked, pickedId: picked === undefined ? undefined : idOf.get(picked), targetOf: targets === null ? null : targetOf };
  }, [held, moving, movingTitle, places]);
  const viewport = useViewport();
  const { waiting, show } = useWaiting();
  // A card that the newest Listing dropped, still drawn while order changes wait: a tap on it applies them, since it is gone.
  const goneIds = useMemo(() => {
    if (waiting === null) return null;
    const present = new Set(newest.map((row) => row.id));
    return new Set(held.flatMap((row) => (row.kind === 'row' && !present.has(row.id) ? [row.id] : [])));
  }, [waiting, newest, held]);
  // From the newest Listings and not through the Touch hold: a tint moves no row, so it shows at once.
  const isLastOpened = useMemo(() => lastOpenedRow(boards, lastOpened), [boards, lastOpened]);
  const frameOf = (rowId: string) => (viewport.probing ? (frame: Frame) => viewport.frame(rowId, frame) : undefined);
  // Go Home: scroll to the first card of the Host. A Host that has answered with no card has none to scroll to.
  useEffect(() => {
    if (!toHost) return;
    const first = held.find((item): item is Extract<SectionRow, { kind: 'row' }> => item.kind === 'row' && item.hostId === toHost);
    if (first !== undefined) onScrolled(first.id);
    // The held rows come a render after the Host's own: no card to wait for means the Host has none.
    else if (feeds[toHost]?.answered === true && !sections.some((section) => section.rows.some((listed) => listed.hostId === toHost))) onScrolled(null);
  }, [toHost, held, sections, feeds, onScrolled]);

  useEffect(() => {
    onMoving(holding ? movingTitle : null);
    return () => onMoving(null);
  }, [holding, movingTitle, onMoving]);

  const toggleOpened = (row: OpenableRow) => setOpened((shown) => toggled(shown, row));
  const sendMove = (target: MoveTarget) => {
    if (moving === null) return;
    setMoving(null);
    const feed = feeds[moving.hostId];
    if (feed === undefined) return;
    void feed.order(moving.card, target.kind === 'drop' ? { kind: 'drop', drop: target.drop }
      : target.kind === 'put' ? { kind: 'put', key: target.key, pastLine: target.pastLine }
      : { kind: 'action', action: target.action });
  };
  const moveRole = (id: string): MoveRole => {
    if (picked === undefined || targetOf === null) return { kind: 'none' };
    if (id === pickedId) return { kind: 'picked' };
    const target = targetOf.get(id);
    return target === undefined
      ? { kind: 'none' }
      : { kind: 'target', label: moveTargetLabel(target), card: target.kind === 'order' ? cardTitle(picked.row) : undefined, onPress: () => sendMove(target) };
  };
  // While a card moves, a tap does not leave the screen, and no row has a menu.
  const movingActions: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: toggleOpened };
  const listActions: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: toggleOpened };

  const renderRow = (id: string, hostId: string | null | undefined, row: HostScreenRow, gone: boolean, marked: boolean) => {
    const host = namings === null || hostId === null || hostId === undefined ? undefined : namings.get(hostId);
    if (targetOf !== null) return <HostScreenRowView row={row} palette={palette} actions={movingActions} move={moveRole(id)} host={host} marked={marked} />;
    const feed = hostId === null || hostId === undefined ? undefined : feeds[hostId];
    if (feed === undefined) return <HostScreenRowView row={row} palette={palette} actions={listActions} host={host} marked={marked} />;
    const actions: RowActions = { ...feed.actions, onToggle: toggleOpened };
    if (gone) {
      const applied = () => {
        say('a tap on a card that the Host removed: the waiting changes show instead');
        show();
      };
      actions.onOpenSession = applied;
      actions.onOpenTopic = applied;
      actions.onOpenBoardSession = applied;
    }
    return <HostScreenRowView row={row} palette={palette} attached={feed.attachedFor(row)} actions={actions} host={host} status={onCards(feed.status, row.kind === 'topic' ? 'topic' : 'session')} marked={marked} />;
  };

  return (
    <>
      {holding ? (
        // The bar stays on screen while the list scrolls to a target: Cancel is in it, next to the title.
        <HostsMenu palette={palette} movingTitle={movingTitle} feeds={live} hosts={hosts} hiddenHosts={hiddenHosts} onHide={onHide} onCancelMove={movingTitle !== null ? () => setMoving(null) : null} />
      ) : null}
      {hosts.map((host) => (
        // A held Connection for each shown Host: Board has no collapse.
        <HostFeed key={host.id} host={host} view="board" held onFeed={onFeed} onMove={onMove} />
      ))}
      {held.map((item) => {
        if (item.kind === 'title') return <GroupTitle key={item.id} titleId={item.id} palette={palette} onFrame={frameOf(item.id)}>{item.text}</GroupTitle>;
        if (item.kind !== 'row') return null;
        const feed = item.hostId ? feeds[item.hostId] : undefined;
        const dimmed = onCards(feed?.status ?? null, item.row.kind === 'topic' ? 'topic' : 'session') !== undefined;
        const marked = isLastOpened(item.hostId, item.row);
        return (
          <GroupedRow key={item.id} rowId={item.id} place={item.place} gapBelow={item.gapBelow} palette={palette} dimmed={dimmed} marked={marked} onFrame={frameOf(item.id)}>
            {renderRow(item.id, item.hostId, item.row, goneIds?.has(item.id) === true, marked)}
          </GroupedRow>
        );
      })}
    </>
  );
}

interface Laid {
  sections: OneListSection[];
  items: ReturnType<typeof listItems>;
}

/**
 * The list of the Hosts' Listings, as one answer for each set of Listings (a
 * set is told apart by its identity). The Touch hold asks for the list of the
 * Listings on screen and of the newest ones (ADR 0083). The move's targets come
 * from the rows on screen.
 */
function layoutOf(hostIds: readonly string[], shown: ReadonlySet<OpenableRow>, noTopicOrder: FrozenOrder | null): (listed: ReadonlyMap<string, HostBoard>) => Laid {
  const made = new WeakMap<ReadonlyMap<string, HostBoard>, Laid>();
  return (listed) => {
    const had = made.get(listed);
    if (had !== undefined) return had;
    const sections = oneList(hostIds.flatMap((id) => listed.get(id) ?? []), shown, noTopicOrder);
    const laid = { sections, items: listItems(sections) };
    made.set(listed, laid);
    return laid;
  };
}
