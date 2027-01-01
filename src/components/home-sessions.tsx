import { useCallback, useEffect, useMemo, useState } from 'react';

import { GroupedRow } from '@/components/home-list-parts';
import { HostFeed, type HostFeedState } from '@/components/home-host-feed';
import { HostsMenu } from '@/components/home-hosts-menu';
import { listItems } from '@/components/home-list-items';
import type { SectionRow } from '@/components/home-section-rows';
import { HostScreenRowView, type RowActions } from '@/components/host-screen-row-view';
import type { Appearance } from '@/constants/app-theme';
import type { HostNaming } from '@/domain/host-mark';
import { lastOpenedRow } from '@/domain/last-opened';
import { onCards } from '@/domain/host-status';
import { type HostBoard, sessionEntries, sessionsList } from '@/domain/one-list';
import type { Frame } from '@/domain/viewport-probe';
import type { FrozenOrder } from '@/domain/session-order';
import type { ScreenNotice } from '@/domain/screen-notice';
import { useFrozenOrder } from '@/hooks/use-frozen-order';
import { useAnsweredBoards } from '@/hooks/use-answered-boards';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import { useHeldList, useViewport } from '@/hooks/use-touch-hold';
import type { Host as HostRecord, LastOpened } from '@/storage/records';

export const SESSIONS_LIST_ID = 'sessions-list';

export interface HomeSessionsProps {
  hosts: readonly HostRecord[];
  /** Hosts that are hidden on Home: the ⋯ menu shows each again. */
  hiddenHosts: readonly HostRecord[];
  /** How each shown Host is named on its rows, or null when only one Host is on (ADR 0086). */
  namings: ReadonlyMap<string, HostNaming> | null;
  /** The Session row to mark, or null while Mark Last Opened is off (ADR 0115). */
  lastOpened: LastOpened | null;
  palette: Appearance;
  /** Whether this list is the view on show. False for the one on its way in: its rows are drawn as they come, and it has no ⋯ menu. */
  holding: boolean;
  /** The Host to scroll to the first Session of, from Go Home. */
  toHost: string | undefined;
  /** Goes up when the order settles anew: a pull to refresh, or Home back from another screen. */
  settles: number;
  /** Says a scroll to `toHost` was made, or that there is none to make. */
  onScrolled: (rowId: string | null) => void;
  onNotices: (hostId: string, notices: readonly ScreenNotice[]) => void;
  onHide: (hostId: string, hidden: boolean) => void;
}

/**
 * Home's Sessions view as one list (ADR 0085): the running Sessions of every
 * Host that shows them, most recent activity first, with no Host headers. The
 * order is settled when the view comes on screen and stays until the app comes
 * back or the user settles to refresh; a row's own content updates in place. Each
 * Host's rows come from its feed; the list draws them through the Touch hold,
 * so a Session that is gone leaves only when no row under a finger moves.
 */
export function HomeSessions({ hosts, hiddenHosts, namings, lastOpened, palette, holding, toHost, settles, onScrolled, onNotices, onHide }: HomeSessionsProps) {
  const [feeds, setFeeds] = useState<Readonly<Record<string, HostFeedState>>>({});
  const onFeed = useCallback((state: HostFeedState) => setFeeds((had) => (had[state.host.id] === state ? had : { ...had, [state.host.id]: state })), []);
  const live = hosts.flatMap((host) => feeds[host.id] ?? []);
  const hostIds = useShallowStable(hosts.map((host) => host.id));
  const boards = useShallowStable(live.map((feed) => feed.board));
  const counts = live.map((feed) => ({ hostId: feed.host.id, writes: feed.answeredWrites, refreshes: feed.refreshes }));

  useEffect(() => {
    for (const feed of live) onNotices(feed.host.id, feed.notices);
  });
  useEffect(() => () => {
    for (const hostId of hostIds) onNotices(hostId, []);
  }, [hostIds, onNotices]);

  const order = useFrozenOrder(
    useMemo(() => sessionEntries(boards), [boards]),
    live.filter((feed) => feed.answered && feed.board.tab === 'sessions').map((feed) => feed.host.id),
    true,
    settles,
  );
  const units = useAnsweredBoards(live);
  const build = useMemo(() => rowsOf(hostIds, order), [hostIds, order]);
  const newest = useMemo(() => build(units), [build, units]);
  const held = useHeldList(SESSIONS_LIST_ID, units, build, { holding, scope: 'sessions', newest, inputs: [], counts });
  const viewport = useViewport();
  const isLastOpened = useMemo(() => lastOpenedRow(boards, lastOpened), [boards, lastOpened]);
  const frameOf = (rowId: string) => (viewport.probing ? (frame: Frame) => viewport.frame(rowId, frame) : undefined);

  useEffect(() => {
    if (!toHost) return;
    const first = held.find((item): item is Extract<SectionRow, { kind: 'row' }> => item.kind === 'row' && item.hostId === toHost);
    if (first !== undefined) onScrolled(first.id);
    // The held rows come a render after the Host's own: no row to wait for means the Host has none.
    else if (feeds[toHost]?.answered === true && !newest.some((item) => item.kind === 'row' && item.hostId === toHost)) onScrolled(null);
  }, [toHost, held, newest, feeds, onScrolled]);

  const rowActions = (hostId: string): RowActions => ({ ...feeds[hostId]!.actions, onToggle: () => {} });

  return (
    <>
      {holding ? <HostsMenu palette={palette} feeds={live} hosts={hosts} hiddenHosts={hiddenHosts} onHide={onHide} /> : null}
      {hosts.map((host) => (
        <HostFeed key={host.id} host={host} view="sessions" held onFeed={onFeed} onMove={noMove} />
      ))}
      {held.map((item) => {
        if (item.kind !== 'row') return null;
        const hostId = item.hostId;
        const feed = hostId == null ? undefined : feeds[hostId];
        const marked = isLastOpened(hostId, item.row);
        return (
          <GroupedRow key={item.id} rowId={item.id} place={item.place} gapBelow={item.gapBelow} palette={palette} dimmed={onCards(feed?.status ?? null, 'session') !== undefined} marked={marked} onFrame={frameOf(item.id)}>
            <HostScreenRowView
              row={item.row}
              palette={palette}
              attached={feed?.attachedFor(item.row)}
              actions={feed === undefined ? NO_ACTIONS : rowActions(feed.host.id)}
              host={hostId == null ? undefined : namings?.get(hostId)}
              status={onCards(feed?.status ?? null, 'session')}
              marked={marked}
            />
          </GroupedRow>
        );
      })}
    </>
  );
}

const noMove = () => {};
const NO_ACTIONS: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: () => {} };

function rowsOf(hostIds: readonly string[], order: FrozenOrder | null): (listed: ReadonlyMap<string, HostBoard>) => SectionRow[] {
  return (listed) => listItems(sessionsList(hostIds.flatMap((id) => listed.get(id) ?? []), order));
}
