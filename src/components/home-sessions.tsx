import { useCallback, useEffect, useMemo, useState } from 'react';

import { GroupedRow, MARKED_ROWS } from '@/components/home-list-parts';
import { HostFeed, type HostFeedState } from '@/components/home-host-feed';
import { HostsMenu } from '@/components/home-hosts-menu';
import { listItems, stripItems } from '@/components/home-list-items';
import type { SectionRow } from '@/components/home-section-rows';
import { StripLine, useStripLine } from '@/components/home-strip-line';
import { HostScreenRowView, type RowActions } from '@/components/host-screen-row-view';
import type { Appearance } from '@/constants/app-theme';
import { type HostBoard, sessionEntries, sessionsList } from '@/domain/one-list';
import type { Frame } from '@/domain/viewport-probe';
import type { FrozenOrder } from '@/domain/session-order';
import type { ScreenNotice } from '@/domain/screen-notice';
import { useFrozenOrder } from '@/hooks/use-frozen-order';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import { useHeldList, useViewport } from '@/hooks/use-touch-hold';
import type { Host as HostRecord } from '@/storage/records';

/** The id of the Sessions view's list among the Touch hold's. */
export const SESSIONS_LIST_ID = 'sessions-list';

export interface HomeSessionsProps {
  hosts: readonly HostRecord[];
  /** Hosts that are hidden on Home: the ⋯ menu shows each again. */
  hiddenHosts: readonly HostRecord[];
  /** The colour of each shown Host as a hex string, or null when only one Host is on (ADR 0084). */
  colours: ReadonlyMap<string, string> | null;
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
export function HomeSessions({ hosts, hiddenHosts, colours, palette, holding, toHost, settles, onScrolled, onNotices, onHide }: HomeSessionsProps) {
  const [feeds, setFeeds] = useState<Readonly<Record<string, HostFeedState>>>({});
  const onFeed = useCallback((state: HostFeedState) => setFeeds((had) => (had[state.host.id] === state ? had : { ...had, [state.host.id]: state })), []);
  const live = hosts.flatMap((host) => feeds[host.id] ?? []);
  const boards = useShallowStable(live.map((feed) => feed.board));
  const strip = useStripLine(live);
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
  const order = useFrozenOrder(
    useMemo(() => sessionEntries(boards), [boards]),
    live.filter((feed) => feed.answered && feed.board.tab === 'sessions').map((feed) => feed.host.id),
    true,
    settles,
  );
  const units = useMemo(() => new Map(boards.map((board) => [board.hostId, board])), [boards]);
  const build = useMemo(() => rowsOf(hostIds, order, strip), [hostIds, order, strip]);
  const newest = useMemo(() => build(units), [build, units]);
  const held = useHeldList(SESSIONS_LIST_ID, units, build, { holding, scope: 'sessions', newest, inputs: [], counts });
  const viewport = useViewport();
  const frameOf = (rowId: string) => (viewport.probing ? (frame: Frame) => viewport.frame(rowId, frame) : undefined);

  // Go Home: scroll to the first Session of the Host. A Host that has answered with no Session has none to scroll to.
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
      {holding ? <HostsMenu feeds={live} hosts={hosts} hiddenHosts={hiddenHosts} onHide={onHide} /> : null}
      {hosts.map((host) => (
        <HostFeed key={host.id} host={host} view="sessions" held onFeed={onFeed} onMove={noMove} />
      ))}
      {held.map((item) => {
        if (item.kind === 'strip') {
          return <StripLine key={item.id} rowId={item.id} strip={item.strip} moving={null} palette={palette} feeds={feeds} colours={colours} />;
        }
        if (item.kind !== 'row') return null;
        const hostId = item.hostId;
        const feed = hostId == null ? undefined : feeds[hostId];
        const mark = hostId == null || !MARKED_ROWS.has(item.row.kind) ? undefined : colours?.get(hostId);
        return (
          <GroupedRow key={item.id} rowId={item.id} place={item.place} gapBelow={item.gapBelow} palette={palette} dimmed={feed?.problem === true} mark={mark} onFrame={frameOf(item.id)}>
            <HostScreenRowView
              row={item.row}
              palette={palette}
              attached={feed?.attachedFor(item.row)}
              actions={feed === undefined ? NO_ACTIONS : rowActions(feed.host.id)}
              hostName={mark === undefined ? undefined : feed?.host.displayName}
            />
          </GroupedRow>
        );
      })}
    </>
  );
}

const noMove = () => {};
const NO_ACTIONS: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: () => {} };

/** The strip line, then the one list, as the rows that the Touch hold keeps. */
function rowsOf(hostIds: readonly string[], order: FrozenOrder | null, strip: ReturnType<typeof useStripLine>): (listed: ReadonlyMap<string, HostBoard>) => SectionRow[] {
  return (listed) => [
    ...stripItems(strip, null),
    ...listItems(sessionsList(hostIds.flatMap((id) => listed.get(id) ?? []), order)),
  ];
}
