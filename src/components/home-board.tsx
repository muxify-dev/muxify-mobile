import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Button, HStack, Menu, ProgressView, Text, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonStyle,
  controlSize,
  font,
  foregroundColor,
  frame,
  id,
  padding,
} from '@expo/ui/swift-ui/modifiers';

import { CARD_GAP, GroupedRow, GroupTitle, groupPlace, HOST_GAP } from '@/components/home-list-parts';
import { HostFeed, type HostFeedState } from '@/components/home-host-feed';
import { rowHeight } from '@/components/host-screen-row-height';
import { HostScreenRowView, rowKey, type MoveRole, type RowActions } from '@/components/host-screen-row-view';
import type { Appearance } from '@/constants/app-theme';
import { cardTitle, type CardRow, type HostScreenRow, type OpenableRow } from '@/domain/host-screen';
import { findCardRow, moveTargetLabel, moveTargets, type HostPlace, type MoveTarget } from '@/domain/host-screen-move';
import { hostStrip, type HostStrip } from '@/domain/host-strip';
import { oneList, type OneListSection } from '@/domain/one-list';
import { waitingText } from '@/domain/order-wait';
import type { Frame } from '@/domain/viewport-probe';
import type { ScreenNotice } from '@/domain/screen-notice';
import { useHeldRows, useViewport, useWaiting } from '@/hooks/use-touch-hold';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import { toggled } from '@/lib/toggled';
import type { Host as HostRecord } from '@/storage/records';
import type { BoardCard } from '@/topics/board-card';
import type { SectionRow, StripItem } from '@/components/home-section-rows';

/** The id of the one list among the Touch hold's: its rows are all the Hosts' rows together. */
export const ONE_LIST_ID = 'one-list';

/** The ids of the strip line and of the rows with no Host in Home's scroll targets. */
const LIST = 'list';

export interface HomeBoardProps {
  hosts: readonly HostRecord[];
  /** Hosts that are hidden on Home: the ⋯ menu shows each again. */
  hiddenHosts: readonly HostRecord[];
  palette: Appearance;
  /** Whether this list is the view on show. False for the one on its way in: its rows are drawn as they come, and it has no ⋯ menu. */
  holding: boolean;
  /** The Host to scroll to the first card of, from Go Home. */
  toHost: string | undefined;
  /** Says a scroll to `toHost` was made, or that there is none to make. */
  onScrolled: (rowId: string | null) => void;
  onNotices: (hostId: string, notices: readonly ScreenNotice[]) => void;
  onHide: (hostId: string, hidden: boolean) => void;
}

/**
 * Home's Board as one list (ADR 0082): the Pinned cards of every Host, then the
 * cards above each Host's Bench line, then the Bench row, then No Topic, with
 * no Host headers. Each Host's rows come from its feed; the list sorts them by
 * their keys (`oneList`), draws them through the Touch hold, and moves a card
 * next to any card in its group, through the card's own Host.
 *
 * Above the rows, at most one line: a Host that is not live (`hostStrip`), or
 * what a move says with its Cancel.
 */
export function HomeBoard({ hosts, hiddenHosts, palette, holding, toHost, onScrolled, onNotices, onHide }: HomeBoardProps) {
  const [feeds, setFeeds] = useState<Readonly<Record<string, HostFeedState>>>({});
  const [opened, setOpened] = useState<ReadonlySet<OpenableRow>>(new Set());
  /** The card the user moves: picked from its menu, until a target or Cancel is tapped. */
  const [moving, setMoving] = useState<{ hostId: string; card: BoardCard } | null>(null);
  const onFeed = useCallback((state: HostFeedState) => setFeeds((had) => (had[state.host.id] === state ? had : { ...had, [state.host.id]: state })), []);
  const onMove = useCallback((hostId: string, card: BoardCard) => setMoving({ hostId, card }), []);

  const live = hosts.flatMap((host) => feeds[host.id] ?? []);
  const boards = useShallowStable(live.map((feed) => feed.board));
  const strip = useStripLine(live);
  const refreshes = useRefreshes(live);
  const answeredWrites = live.reduce((sum, feed) => sum + feed.answeredWrites, 0);

  useEffect(() => {
    for (const feed of live) onNotices(feed.host.id, feed.notices);
  });
  useEffect(() => () => {
    for (const host of hosts) onNotices(host.id, []);
    // Only a Host that leaves Home or the list that unmounts: `hosts` as it was in the last render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hosts.map((host) => host.id).join()]);

  const { sections, picked, targets } = useMemo(() => {
    // A move opens the Bench: a card cannot go where the list hides it.
    const shown = moving === null ? opened : new Set<OpenableRow>([...opened, 'bench']);
    const sections = oneList(boards, shown);
    const places = new Map<string, HostPlace>(boards.map((board) => [board.hostId, { keyed: board.keyed, lineKey: board.lineKey }]));
    // A Listing pushed during the move can drop the picked card, and the move ends with it.
    const picked = moving === null ? undefined : findCardRow(sections, moving.hostId, moving.card);
    const targets = picked === undefined || moving === null ? null : moveTargets(sections, moving, places);
    return { sections, picked, targets };
  }, [boards, opened, moving]);

  const movingTitle = picked === undefined ? null : cardTitle(picked.row as CardRow);
  const newest = useMemo<SectionRow[]>(() => [
    ...(strip === null && movingTitle === null ? [] : [{
      kind: 'strip' as const,
      id: `${LIST}:strip`,
      height: movingTitle !== null ? 'moving' : `strip:${strip?.kind}`,
      strip,
      moving: movingTitle,
    }]),
    ...listItems(sections),
  ], [sections, strip, movingTitle]);
  // The rows come in the order that the Touch hold keeps on screen (ADR 0081), each with the newest content.
  // Hiding or showing a Host is the user's own choice: its rows go or come at once.
  const shownHosts = useMemo(() => hosts.map((host) => host.id).join(), [hosts]);
  const held = useHeldRows(ONE_LIST_ID, newest, { holding, scope: 'board', inputs: [opened, moving, refreshes, shownHosts], answeredWrites });
  const viewport = useViewport();
  /** A row says where it is only while the order wait asks. */
  const frameOf = (rowId: string) => (viewport.probing ? (frame: Frame) => viewport.frame(rowId, frame) : undefined);
  // The order changes that wait (ADR 0083) share the strip line: the line is theirs when no Host-state line or move is there.
  const { waiting, show } = useWaiting();
  const wait = useMemo<WaitingLine | null>(() => {
    if (!holding || waiting === null || movingTitle !== null) return null;
    const names = hosts.filter((host) => waiting.hosts.includes(host.id)).map((host) => host.displayName);
    return names.length === 0 ? null : { text: waitingText(names, waiting.count), show };
  }, [holding, waiting, movingTitle, hosts, show]);
  const items = useMemo<readonly SectionRow[]>(
    () => (wait === null || held[0]?.kind === 'strip' ? held : [WAITING_ROW, ...held]),
    [held, wait],
  );

  // Go Home: scroll to the first card of the Host. A Host that has answered with no card has none to scroll to.
  useEffect(() => {
    if (!toHost) return;
    const first = items.find((item): item is Extract<SectionRow, { kind: 'row' }> => item.kind === 'row' && item.hostId === toHost);
    if (first !== undefined) onScrolled(first.id);
    // The held rows come a render after the Host's own: no card to wait for means the Host has none.
    else if (feeds[toHost]?.answered === true && !sections.some((section) => section.rows.some((listed) => listed.hostId === toHost))) onScrolled(null);
  }, [toHost, items, sections, feeds, onScrolled]);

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
  const targetOf = useMemo(() => new Map([...(targets?.rows ?? [])].map(([listed, target]) => [listed.row, target])), [targets]);
  const moveRole = (row: HostScreenRow): MoveRole => {
    if (picked === undefined || targets === null) return { kind: 'none' };
    if (row === picked.row) return { kind: 'picked' };
    const target = targetOf.get(row);
    return target === undefined
      ? { kind: 'none' }
      : { kind: 'target', label: moveTargetLabel(target), card: target.kind === 'order' ? cardTitle(picked.row as CardRow) : undefined, onPress: () => sendMove(target) };
  };
  // While a card moves, a tap does not leave the screen, and no row has a menu.
  const movingActions: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: toggleOpened };
  const listActions: RowActions = { onOpenSession: () => {}, onOpenTopic: () => {}, onToggle: toggleOpened };

  const renderRow = (hostId: string | null | undefined, row: HostScreenRow) => {
    if (targets !== null) return <HostScreenRowView row={row} palette={palette} actions={movingActions} move={moveRole(row)} />;
    const feed = hostId === null || hostId === undefined ? undefined : feeds[hostId];
    if (feed === undefined) return <HostScreenRowView row={row} palette={palette} actions={listActions} />;
    return <HostScreenRowView row={row} palette={palette} attached={feed.attachedFor(row)} actions={{ ...feed.actions, onToggle: toggleOpened }} />;
  };

  return (
    <>
      {holding ? (
        // The bar stays on screen while the list scrolls to a target: Cancel is in it, and the Hosts' menu waits.
        movingTitle !== null ? (
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button accessibilityLabel="Cancel Move" onPress={() => setMoving(null)}>Cancel</Stack.Toolbar.Button>
          </Stack.Toolbar>
        ) : <HostsMenu feeds={live} hosts={hosts} hiddenHosts={hiddenHosts} onHide={onHide} />
      ) : null}
      {hosts.map((host) => (
        // A held Connection for each shown Host: Board has no collapse.
        <HostFeed key={host.id} host={host} held onFeed={onFeed} onMove={onMove} />
      ))}
      {items.map((item) => {
        if (item.kind === 'strip') {
          return (
            <StripLine key={item.id} rowId={item.id} strip={item.strip} moving={item.moving} wait={wait} palette={palette} feeds={feeds} />
          );
        }
        if (item.kind === 'title') return <GroupTitle key={item.id} titleId={item.id} palette={palette} onFrame={frameOf(item.id)}>{item.text}</GroupTitle>;
        if (item.kind !== 'row') return null;
        const dimmed = item.hostId !== null && item.hostId !== undefined && feeds[item.hostId]?.problem === true;
        return (
          <GroupedRow key={item.id} rowId={item.id} place={item.place} gapBelow={item.gapBelow} palette={palette} dimmed={dimmed} onFrame={frameOf(item.id)}>
            {renderRow(item.hostId, item.row)}
          </GroupedRow>
        );
      })}
    </>
  );
}

/**
 * How many times a Host has answered anew the rows that it showed from an earlier
 * Listing (a cold start, a return to the foreground, a new Connection). That
 * refresh is the user's own: it shows at once, not behind "N changes · Show"
 * (ADR 0083). A Host that was never seen is no refresh: its cards are an order
 * change like any other.
 */
function useRefreshes(feeds: readonly HostFeedState[]): number {
  const seen = useRef({ cached: new Set<string>(), count: 0 });
  for (const feed of feeds) {
    const id = feed.host.id;
    if (feed.cached) seen.current.cached.add(id);
    else if (seen.current.cached.delete(id) && feed.listed) seen.current.count += 1;
  }
  return seen.current.count;
}

/** The strip line over Home's list: the Hosts that are not live, from their feeds, with a stable identity while the words stay. */
function useStripLine(feeds: readonly HostFeedState[]): HostStrip | null {
  const strip = hostStrip(feeds.map((feed) => ({ hostId: feed.host.id, name: feed.host.displayName, state: feed.state })));
  const key = JSON.stringify(strip === null ? null : [strip.kind, strip.text, strip.kind === 'one' ? [strip.host.hostId, strip.host.state] : strip.hosts.map((host) => [host.hostId, host.state.text])]);
  // The key says when the line changed; the object is the one of the render that made the key.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => strip, [key]);
}

/**
 * The Board's groups as cards: one for each section, except that the No Topic
 * row joins the Bench row's card, which is then the last. A group's title goes
 * above its card, not in it.
 */
function listItems(sections: readonly OneListSection[]): Extract<SectionRow, { kind: 'title' | 'row' }>[] {
  const cards: OneListSection[][] = [];
  sections.forEach((section, at) => {
    if (section.id === 'no-topic' && sections[at - 1]?.id === 'bench') cards[cards.length - 1]!.push(section);
    else cards.push([section]);
  });
  return cards.flatMap((card, cardAt) => {
    const title = card[0]!.title;
    const rows = card.flatMap((section) => section.rows);
    const gapBelow = cardAt === cards.length - 1 ? HOST_GAP : CARD_GAP;
    return [
      ...(title === null ? [] : [{ kind: 'title', id: `${LIST}:title:${card[0]!.id}:${title}`, height: 'title', text: title } as const]),
      ...rows.map(({ hostId, row, index }, at) => ({
        kind: 'row',
        id: `${hostId ?? LIST}:${rowKey(row, index)}`,
        height: rowHeight(row),
        hostId,
        row,
        place: groupPlace(at, rows.length),
        gapBelow,
      }) as const),
    ];
  });
}

/** The line of order changes that wait: its words and what Show does. */
interface WaitingLine {
  text: string;
  show: () => void;
}

/** The strip line's slot when only a wait fills it. It is no row of the hold: the hold's own rows come after it. */
const WAITING_ROW: StripItem = { kind: 'strip', id: `${LIST}:strip`, height: 'waiting', strip: null, moving: null };

/** The height of the strip line: one line of 13 pt text, a line that moves no row under it. */
const STRIP_HEIGHT = 24;

/**
 * The one line at the top of the list. A Host that is not live names itself
 * and its state, with Try again; two or more share one line with Details,
 * which lists each with its Try again. While a card moves, it says which
 * (Cancel is in the bar). With no Host that is not live, order changes that
 * wait say "N changes · Show"; with one, Show is in Details, and a Host that is
 * not live always keeps the words of the line (ADR 0083).
 */
function StripLine({ rowId, strip, moving, wait, palette, feeds }: {
  rowId: string;
  strip: HostStrip | null;
  moving: string | null;
  wait: WaitingLine | null;
  palette: Appearance;
  feeds: Readonly<Record<string, HostFeedState>>;
}) {
  const words = [font({ size: 13 }), foregroundColor(palette.secondaryLabel)];
  const accent = [buttonStyle('plain'), font({ size: 13, weight: 'semibold' }), foregroundColor(palette.controlAccent)];
  return (
    <VStack alignment="leading" spacing={0} modifiers={[id(rowId), padding({ horizontal: 32, top: 6, bottom: 6 }), frame({ maxWidth: 3000, alignment: 'leading' })]}>
      <HStack spacing={4} modifiers={[frame({ maxWidth: 3000, height: STRIP_HEIGHT, alignment: 'leading' })]}>
        {moving !== null ? (
          <>
            <Text modifiers={words}>{`Moving ${moving}`}</Text>
          </>
        ) : strip === null ? (
          wait === null ? null : (
            <>
              <Text modifiers={words}>{wait.text}</Text>
              <Text modifiers={words}>·</Text>
              <Button label="Show" onPress={wait.show} modifiers={[...accent, accessibilityLabel('Show changes')]} />
            </>
          )
        ) : strip.kind === 'one' && wait === null ? (
          <>
            {strip.host.state.busy ? <ProgressView modifiers={[controlSize('mini'), frame({ width: 16, height: 16 })]} /> : null}
            <Text modifiers={words}>{strip.text}</Text>
            {strip.host.state.tryAgain ? (
              <>
                <Text modifiers={words}>·</Text>
                <Button label="Try again" onPress={() => feeds[strip.host.hostId]?.retry()} modifiers={[...accent, accessibilityLabel(`Try ${strip.host.name} again`)]} />
              </>
            ) : null}
          </>
        ) : (
          <>
            <Text modifiers={words}>{strip.kind === 'many' ? strip.text : `${strip.host.name} · Not updated`}</Text>
            <Text modifiers={words}>·</Text>
            <Menu label="Details" modifiers={[...accent, accessibilityLabel('Host details')]}>
              {(strip.kind === 'many' ? strip.hosts : [strip.host]).map((host) => (
                <Button
                  key={host.hostId}
                  label={host.state.tryAgain ? `${host.name} · ${host.state.text} · Try again` : `${host.name} · ${host.state.text}`}
                  systemImage={host.state.tryAgain ? 'arrow.clockwise' : undefined}
                  onPress={() => feeds[host.hostId]?.retry()}
                />
              ))}
              {wait === null ? null : <Button label={`${wait.text} · Show`} systemImage="arrow.down.circle" onPress={wait.show} />}
            </Menu>
          </>
        )}
      </HStack>
    </VStack>
  );
}

/**
 * Home's ⋯ menu: one submenu for each Host with its own items, and Show for
 * each Host that is hidden. A hidden Host shows no cards and holds no
 * Connection.
 */
function HostsMenu({ feeds, hosts, hiddenHosts, onHide }: {
  feeds: readonly HostFeedState[];
  hosts: readonly HostRecord[];
  hiddenHosts: readonly HostRecord[];
  onHide: (hostId: string, hidden: boolean) => void;
}) {
  const feedOf = (hostId: string) => feeds.find((feed) => feed.host.id === hostId);
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Hosts">
        {hosts.map((host) => {
          const feed = feedOf(host.id);
          return (
            <Stack.Toolbar.Menu key={host.id} title={host.displayName} accessibilityLabel={`Options for ${host.displayName}`}>
              <Stack.Toolbar.MenuAction icon="terminal" onPress={() => feed?.newSession()}>New Session</Stack.Toolbar.MenuAction>
              {feed?.sessionsOnly === true ? null : (
                <Stack.Toolbar.MenuAction icon="folder.badge.plus" onPress={() => feed?.newTopic()}>New Topic</Stack.Toolbar.MenuAction>
              )}
              {feed?.hasTopics === true ? (
                <Stack.Toolbar.MenuAction icon="envelope.open" onPress={() => feed.markAllRead()}>Mark All as Read</Stack.Toolbar.MenuAction>
              ) : null}
              <Stack.Toolbar.MenuAction icon="eye.slash" onPress={() => onHide(host.id, true)}>Hide</Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          );
        })}
        {hiddenHosts.map((host) => (
          <Stack.Toolbar.MenuAction key={host.id} icon="eye" onPress={() => onHide(host.id, false)}>{`Show ${host.displayName}`}</Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  );
}
