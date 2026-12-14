import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View,
  type GestureResponderEvent, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ViewProps,
  type ViewToken,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { slowStartIn, slowStartLine, startingLine, type AgentStart } from '@/chat/agent-start';
import type { ApprovalAnswers } from '@/chat/answer';
import type { ChatListEvent, SavedPlace } from '@/chat/chat-list-contract';
import { activeSubagentCount, chatRows, flattenGroups, groupToolRows, listedSubagents, type ChatRow } from '@/chat/chat-rows';
import type { ConversationEntries, Entry, EntryThread, Subagent } from '@/chat/conversation';
import { emptyConversation, type ConversationState } from '@/chat/conversation-store';
import type { PendingMessage } from '@/chat/pending';
import { chatAdapterNotice } from '@/chat/adapter-notice';
import { useOlderEntries, type EntryRead, type OlderEntries } from '@/chat/older-entries';
import type { TerminalPalette } from '@/constants/app-theme';
import { hostReadNotice, noticesOf, type ScreenNotice } from '@/domain/screen-notice';
import { deviceScrollLog } from '@/diagnostics/device-scroll-log';
import { createScrollWatch } from '@/diagnostics/scroll-watch';
import { subscribeKeyboard } from '@/hooks/use-keyboard';
import { SCREENFUL, useRowBudget } from '@/hooks/use-row-budget';
import { useFailureEvent } from '@/hooks/use-failure-event';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';
import { createVelocityTracker } from '@/lib/inertia';
import { panAxis, swipeOf } from '@/lib/pan-axis';
import { startsAtBackEdge } from '@/navigation/back-swipe';
import { systemClock } from '@/lib/clock';

import { ApprovalCard } from './approval-card';
import { ChatList, type ChatListHandle } from './chat-list';
import { ChatRowView, StatusRow, type RowActions } from './chat-rows';
import { SubAgentsSheet } from './sub-agents-sheet';
import { useWholeEntry, WholeEntrySheet } from './whole-entry-sheet';

interface Point { x: number; y: number }

const NO_PENDING: readonly PendingMessage[] = [];

/** The scroll place of each Pane's chat, in points from the newest row, kept for the process. */
const scrollPlaces = new Map<string, number>();
/** The same on the native engine: the Anchor Row and the points into it (rule 4 of ADR 0072). None at the bottom. */
const nativePlaces = new Map<string, SavedPlace>();

/** What a row cell tells when it has a height, so the scroll watch can name a row that measures again. */
const RowMeasure = createContext<(key: string, height: number) => void>(() => {});

/**
 * The list's own cell View, and nothing more: it passes every prop on, and only
 * adds the row's height to its layout event. The layout is the same whether
 * Scroll logging is on or off.
 */
function MeasuredCell({ cellKey, item: _item, index: _index, onLayout, ...view }: ViewProps & { cellKey: string; item: unknown; index: number }) {
  const measure = useContext(RowMeasure);
  return <View {...view} onLayout={(event: LayoutChangeEvent) => {
    onLayout?.(event);
    measure(cellKey, event.nativeEvent.layout.height);
  }} />;
}

/** A chat counts as at the bottom within this many points of the newest row. */
const AT_BOTTOM = 48;
/** The widest the rows run: on an iPad they sit in a centred column. */
const READING_COLUMN = 720;
/** A horizontal drag is a Pane Swipe after this many points. */
const DRAG_SLOP = 10;
const PILL_SLOP = { top: 8, bottom: 8, left: 12, right: 12 };

export interface ChatViewProps {
  /** Names the Pane's or thread's chat, for its scroll place. */
  scrollKey: string;
  /** Null until the feed's first answer, for a Pane known to be an Agent's: the view says that the conversation loads. */
  conversation: ConversationState | null;
  /** The Pane's Pending Messages, drawn after the Entries. None on a thread screen. */
  pending?: readonly PendingMessage[];
  /** What the screen's NoticeLayer says of this chat, and the read of older Entries behind it: `useChatNotices`. */
  chat: ChatNotices;
  /** When the Status began: the Status row counts from it. Null for a thread, whose Host sends no Status: it has no Status row. */
  statusSince: number | null;
  /** Set while the Pane's Agent has not reported yet: the view says that it starts, in place of the rows and the Status row. */
  start?: AgentStart | null;
  palette: TerminalPalette;
  appearance: 'light' | 'dark';
  /** The Pane Swipe, on a Pane's chat. A thread screen has none. */
  swipe: PaneSwipe | null;
  /** The width a Pane Swipe crosses. */
  width: number;
  /** False while the Terminal View shows: the chat stays mounted, unseen and untouched, so the switch back is at once. */
  shown: boolean;
  /** Reads whole Entries from the Host; null while no Host Server runs. */
  read: EntryRead | null;
  /** Opens a sub-agent's own chat. */
  onOpenThread: (thread: EntryThread) => void;
  /** Opens a link that the user tapped in an Entry's text, as a Phone Tab (ADR 0061). */
  onLink: (url: string) => void;
  /** False while the push of the chat's screen runs: its rows mount after it (ADR 0041). */
  running?: boolean;
  /** How the Pane's Approval cards answer, and the switch to its Terminal View, which a slow start offers too. Null on a thread screen, which shows no cards. */
  approvals?: { answers: ApprovalAnswers; onToTerminal: () => void; onSheet: (open: boolean) => void } | null;
  /** The Settings switch of the native chat list (ADR 0072): the native list draws the chat in place of the React Native one. */
  nativeChosen?: boolean;
}

/** What the screen that holds a Chat View says of it, and the read of the page before its first Entry. */
export interface ChatNotices {
  notices: ScreenNotice[];
  /** The rows of the conversation, before the Tool groups. */
  rows: ChatRow[];
  /** The Host's list of the Pane's sub-agents that the rows read: null while the Host sent none. */
  subagents: readonly Subagent[] | null;
  older: OlderEntries;
  /** The conversation has no row yet, and says that it loads. */
  loading: boolean;
}

/**
 * The Screen Notices of a Chat View, for the NoticeLayer of the screen that
 * holds it: the Chat Adapter's failure is a Blocker with the way out, a
 * conversation that has not come is a Wait, and a page of older Entries that
 * failed is an Event, because the rows already held still work.
 */
export function useChatNotices({ conversation: held, subagents: paneSubagents, pending = NO_PENDING, start = null, read, onOlder, onLeave }: {
  conversation: ConversationState | null;
  /**
   * The Host's list of the Pane's sub-agents. A sub-agent's chat passes its Pane's, since the Host sends the list only
   * on the Pane's feed. Left out, the conversation's own list.
   */
  subagents?: readonly Subagent[] | null;
  pending?: readonly PendingMessage[];
  /** Set while the Pane's Agent starts: the Chat View says so itself, so the conversation does not load yet. */
  start?: AgentStart | null;
  read: EntryRead | null;
  /** Puts a page of older Entries of the conversation `id` in front of the held ones. */
  onOlder: (id: string, page: ConversationEntries) => void;
  /** The way out of a chat that cannot run: the Pane's Terminal View, or Back from a thread. */
  onLeave: { label: string; onPress: () => void };
}): ChatNotices {
  const conversation = held ?? emptyConversation;
  const { entries, markers, agent, turns, adapterFailure } = conversation;
  const subagents = paneSubagents === undefined ? conversation.subagents : paneSubagents;
  const rows = useMemo(() => chatRows({ entries, markers, agent, subagents, turns }, pending), [entries, markers, agent, subagents, turns, pending]);
  const older = useOlderEntries(conversation, read, onOlder);
  const olderFailure = useFailureEvent(older.error);
  const loading = start === null && rows.length === 0 && (held === null || conversation.count > 0);
  const notices = noticesOf(
    adapterFailure === null ? null : chatAdapterNotice(adapterFailure, onLeave),
    loading && { kind: 'wait', key: 'chat-loading', title: 'Loading the conversation' },
    !olderFailure.closed && hostReadNotice({
      key: 'chat-older', read: older, doing: 'Loading earlier messages', failure: 'event', at: olderFailure.at, onClose: olderFailure.close,
    }),
  );
  return { notices, rows, subagents, older, loading };
}

/**
 * The Chat View: a Pane's Agent conversation, or a sub-agent's, read only.
 * Rows that do not fill the view start at the top, as on the Mac. A longer
 * chat opens at its newest row, and the view stays there while the user is.
 * Scrolled up, a "↓ N new" pill says what came and takes the user back. At
 * the oldest row held, it reads the page of Entries before it, and the rows
 * on screen do not move. "Show all" on a tool call or result that the Host
 * cut, or a message too long to draw in its row, opens it whole in a sheet,
 * and a thread row opens the sub-agent's chat. A horizontal drag is
 * the Pane Swipe, with the Surface's thresholds. It mounts one screenful of
 * rows and the rest a few at a time (ADR 0041).
 *
 * What it waits for and why it cannot go on are Screen Notices of the screen
 * that holds it, which `useChatNotices` gives (ADR 0060).
 *
 * While the Agent starts (`start`), it says "Starting …" where the rows go;
 * past 15 s it says that the Agent may wait in its terminal, and offers it.
 *
 * The open Approvals show as cards at the bottom, under the rows and above
 * the Status row, so at the bottom the user sees a card as it comes. Scrolled
 * up, the pill says "Approval waiting ↓" instead of the count of new rows. On
 * the native list they are its Bottom Slot (D3 of ADR 0072), with Starting
 * and "Nothing said yet", so a card that comes does not move the rows.
 */
export function ChatView({
  scrollKey, conversation: held, pending = NO_PENDING, chat, statusSince, start = null, palette, appearance, swipe, width, shown, read, onOpenThread, onLink, running = true,
  approvals = null, nativeChosen = false,
}: ChatViewProps) {
  const conversation = held ?? emptyConversation;
  const { clockOffset } = conversation;
  const { rows: logical, older } = chat;
  // The rows with each run of tool rows as one Tool group. An open group's members join the list after it.
  const rows = useMemo(() => groupToolRows(logical), [logical]);
  // The Host's list of the sub-agents at every depth: the Status row counts the running ones, and its sheet lists them.
  const subAgents = activeSubagentCount(chat.subagents);
  const subAgentRows = useMemo(() => listedSubagents(chat.subagents), [chat.subagents]);
  const [listing, setListing] = useState(false);
  // The last sub-agent ended: the sheet has nothing to list and must not come back with the next one.
  if (listing && subAgents === 0) setListing(false);
  // A tap on a sub-agent closes the sheet first: the Thread Screen opens when the sheet is gone.
  const toOpen = useRef<EntryThread | null>(null);
  const openedFromSheet = useCallback(() => {
    const thread = toOpen.current;
    toOpen.current = null;
    if (thread !== null) onOpenThread(thread);
  }, [onOpenThread]);
  // What opens and closes, by row key: a tool row, a Tool group, a notice, a command's output.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const listed = useMemo(() => flattenGroups(rows, opened), [rows, opened]);
  const cards = approvals !== null && conversation.approvals.length > 0;
  const engine = nativeChosen ? 'native' : 'react-native';
  // The list is inverted: its first item is the newest row, drawn at the bottom.
  const newestFirst = useMemo(() => listed.slice().reverse(), [listed]);
  // The budget counts from the newest row, so a row that comes or opens at the bottom would take the oldest
  // mounted row off the top, under the user's eyes. The rows from the newest through the oldest one mounted stay.
  const [oldestKey, setOldestKey] = useState<string | null>(null);
  const kept = oldestKey === null ? 0 : newestFirst.findIndex((row) => row.key === oldestKey) + 1;
  const { budget, more, full } = useRowBudget(newestFirst.length, running, kept);
  const data = useMemo(() => newestFirst.slice(0, budget), [newestFirst, budget]);
  const oldestMounted = data.at(-1)?.key ?? null;
  if (oldestMounted !== oldestKey) setOldestKey(oldestMounted);

  const [place] = useState(() => scrollPlaces.get(scrollKey) ?? 0);
  // The React Native list mounts at the bottom, and goes to the saved place later (`keepPlace`). The native list
  // opens at its place before its first frame, and says when it is not at the bottom.
  const [atBottom, setAtBottom] = useState(true);
  const [shownEngine, setShownEngine] = useState(engine);
  if (shownEngine !== engine) {
    // The other list mounts in place of this one, at its own place.
    setShownEngine(engine);
    setAtBottom(true);
  }
  const offset = useRef(0);
  // The newest row the user saw at the bottom: the rows after it are "new", and an older page before it is not.
  const newestKey = rows.at(-1)?.key ?? null;
  const [seenKey, setSeenKey] = useState(newestKey);
  if (atBottom && seenKey !== newestKey) setSeenKey(newestKey);
  const unseen = atBottom ? 0 : rowsAfter(rows, seenKey);
  const list = useRef<FlatList<ChatRow>>(null);
  const native = useRef<ChatListHandle>(null);
  // The saved place waits for the rows that reach it. The rows mount after the list does, a few at a time. An offset
  // past the content of a list that holds no row yet is one that iOS moves past the bottom, and keep-still moves an
  // offset while rows mount: either way the place was lost.
  const placeToKeep = useRef(place < AT_BOTTOM ? null : place);
  const [placeKept, setPlaceKept] = useState(place < AT_BOTTOM);
  const viewport = useRef(0);
  const content = useRef(0);
  useEffect(() => () => void scrollPlaces.set(scrollKey, placeToKeep.current ?? offset.current), [scrollKey]);

  // What the Log says about this view's scrolling while Scroll logging is on. It decides and moves nothing.
  const watch = useMemo(() => createScrollWatch(`chat ${scrollKey}`, deviceScrollLog(), systemClock, engine), [scrollKey, engine]);
  useEffect(() => {
    watch.mounted(0);
    return () => watch.unmounted(offset.current);
  }, [watch]);
  useEffect(() => subscribeKeyboard((snapshot) => watch.keyboard(snapshot.software?.height ?? null)), [watch]);
  useEffect(() => watch.bottom(atBottom, kept), [watch, atBottom, kept]);
  // The native list holds every row; the React Native list the ones its budget mounted.
  const watched = engine === 'native' ? newestFirst : data;
  useEffect(() => {
    watch.rows(watched.map((row) => row.key));
  }, [watch, watched]);
  const onViewable = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    watch.visible(viewableItems.map((item) => String(item.key)));
  }, [watch]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    offset.current = contentOffset.y;
    watch.scrolled({ offset: contentOffset.y, content: contentSize.height, viewport: layoutMeasurement.height });
    setAtBottom(offset.current < AT_BOTTOM);
  }, [watch]);
  // Goes to the saved place once the mounted rows reach it, or once every row is mounted and they do not. Until then
  // it asks for more rows, and the list stays unseen at the bottom.
  const keepPlace = () => {
    const want = placeToKeep.current;
    if (want === null || chat.loading || viewport.current === 0 || content.current === 0) return;
    const reach = Math.max(0, content.current - viewport.current);
    if (reach < want && budget < newestFirst.length) {
      if (full) more();
      return;
    }
    placeToKeep.current = null;
    const to = Math.min(want, reach);
    watch.programmatic('saved place', to);
    list.current?.scrollToOffset({ offset: to, animated: false });
    setPlaceKept(true);
  };
  const toBottom = useCallback((who: string) => {
    watch.programmatic(who);
    list.current?.scrollToOffset({ offset: 0, animated: true });
    native.current?.scrollToBottom();
  }, [watch]);
  // The user sent a message: show it, also when they had scrolled up.
  const newestPending = pending.at(-1)?.id ?? null;
  const lastPending = useRef(newestPending);
  useEffect(() => {
    if (newestPending !== null && newestPending !== lastPending.current) toBottom('pending message');
    lastPending.current = newestPending;
  }, [newestPending, toBottom]);

  const toggle = useCallback((key: string) => setOpened((now) => {
    const next = new Set(now);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);

  const whole = useWholeEntry(conversation.id, read);
  const showAll = whole.open;
  const actions = useMemo<RowActions>(
    () => ({ onToggle: toggle, onShowAll: showAll, onOpenThread, onLink }),
    [toggle, showAll, onOpenThread, onLink],
  );
  // The top of the list: mount the next rows held, or, with all of them mounted, read the page before them.
  const onTop = useCallback(() => {
    if (budget < newestFirst.length) more();
    else older.more();
  }, [budget, newestFirst.length, more, older]);

  // The drag is the Pane Swipe's, taken before the list scrolls it; a vertical drag stays the list's.
  const from = useRef<Point | null>(null);
  const sideways = useRef(createVelocityTracker());
  const dragOf = ({ nativeEvent }: GestureResponderEvent) => {
    const start = from.current ?? { x: nativeEvent.pageX, y: nativeEvent.pageY };
    return { dx: nativeEvent.pageX - start.x, dy: nativeEvent.pageY - start.y };
  };
  const panHandlers = swipe === null ? {} : {
    onStartShouldSetResponderCapture: ({ nativeEvent }: GestureResponderEvent) => {
      from.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
      sideways.current.clear();
      sideways.current.add(nativeEvent.pageX, systemClock.now());
      return false;
    },
    onMoveShouldSetResponderCapture: (event: GestureResponderEvent) => {
      const { dx, dy } = dragOf(event);
      return swipe.swipes && !swipe.isTransitioning() && Math.abs(dx) > DRAG_SLOP && panAxis(dx, dy) === 'horizontal' &&
        !startsAtBackEdge(from.current?.x ?? Infinity, dx);
    },
    onResponderTerminationRequest: () => false,
    onResponderMove: (event: GestureResponderEvent) => {
      sideways.current.add(event.nativeEvent.pageX, systemClock.now());
      swipe.drag(dragOf(event).dx, width, true);
    },
    onResponderRelease: (event: GestureResponderEvent) => {
      const direction = swipeOf(dragOf(event).dx, width, sideways.current.velocity(systemClock.now()));
      if (direction) swipe.swipe(direction);
      else swipe.cancel();
    },
    onResponderTerminate: () => swipe.cancel(),
  };

  // On the native list, native decides the drag's axis (D5) and sends a horizontal one here.
  const swiping = useRef(false);
  const onNativeSwipe = ({ phase, dx, velocity }: Extract<ChatListEvent, { type: 'swipe' }>) => {
    if (swipe === null) return;
    if (phase === 'began') swiping.current = swipe.swipes && !swipe.isTransitioning();
    if (!swiping.current) return;
    if (phase === 'began' || phase === 'moved') {
      swipe.drag(dx, width, true);
      return;
    }
    swiping.current = false;
    const direction = phase === 'ended' ? swipeOf(dx, width, velocity) : null;
    if (direction) swipe.swipe(direction);
    else swipe.cancel();
  };
  const onNativeEvent = (event: ChatListEvent) => {
    switch (event.type) {
      case 'atBottom':
        setAtBottom(event.atBottom);
        if (event.atBottom) nativePlaces.delete(scrollKey);
        return;
      case 'place':
        nativePlaces.set(scrollKey, event.place);
        return;
      case 'scroll':
        watch.scrolled({ offset: event.offset, content: event.content, viewport: event.viewport });
        return;
      case 'dragBegin':
        watch.dragBegin(event.offset);
        return;
      case 'dragEnd':
        watch.dragEnd(event.offset, event.velocity);
        return;
      case 'momentumBegin':
        watch.momentumBegin(event.offset);
        return;
      case 'momentumEnd':
        watch.momentumEnd(event.offset);
        return;
      case 'content':
        watch.content(event.height);
        return;
      case 'viewport':
        watch.viewport(event.height);
        return;
      case 'rowHeight':
        watch.rowHeight(event.key, event.height);
        return;
      case 'visible':
        watch.visible(event.keys);
        return;
      case 'anchorHeld':
        watch.anchorHeld(event.anchor, event.by);
        return;
      case 'swipe':
        onNativeSwipe(event);
        return;
      // A tap on a native row does what a tap on its React Native row does.
      case 'toggle':
        toggle(event.key);
        return;
      case 'openThread': {
        const row = listed.find((one) => one.key === event.key);
        if (row?.kind === 'thread') onOpenThread(row.thread);
        return;
      }
      case 'showAll': {
        const entry = conversation.entries.find((one) => one.index === event.entry);
        if (entry !== undefined) showAll(entry);
        return;
      }
      case 'link':
        onLink(event.url);
        return;
      // An older page comes above the Anchor Row, and native holds it still (rule 3).
      case 'topReached':
        older.more();
        return;
      // `ChatList` answers it.
      case 'resync':
        return;
    }
  };

  const offsetX = swipe?.offset;
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: offsetX === undefined ? 0 : offsetX.get() }] }));
  const loading = chat.loading;

  const statusRow = statusSince === null || start !== null ? null : (
    <StatusRow agent={conversation.agent} status={conversation.status} since={statusSince} clockOffset={clockOffset} subAgents={subAgents} onSubAgents={() => setListing(true)} palette={palette} />
  );
  // What the bottom of the list holds after the rows: the open Approvals and the Status row. With no row, what the
  // view says in their place comes before them.
  const bottom = (
    <>
      {approvals === null ? null : conversation.approvals.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} answers={approvals.answers} onToTerminal={approvals.onToTerminal} onSheet={approvals.onSheet} onLink={onLink} palette={palette} />
      ))}
      {statusRow}
    </>
  );
  const empty = start !== null
    ? <Starting start={start} clockOffset={clockOffset} onShowTerminal={approvals?.onToTerminal ?? null} palette={palette} />
    : loading ? null : <Text style={[styles.empty, { color: palette.dim }]}>Nothing said yet</Text>;
  // The rows run in a centred column on a screen wider than it.
  const column = { paddingHorizontal: Math.max(0, (width - READING_COLUMN) / 2) };
  const pill = !atBottom && cards ? (
    <NewPill text="Approval waiting ↓" palette={palette} appearance={appearance} onPress={() => toBottom('approval pill')} testID="chat-approval-waiting" />
  ) : unseen > 0 ? (
    <NewPill text={`↓ ${unseen} new`} label={`${unseen} new`} palette={palette} appearance={appearance} onPress={() => toBottom('new pill')} testID="chat-new" />
  ) : null;

  return (
    <Animated.View
      style={[styles.fill, { backgroundColor: palette.background }, slide, shown ? null : styles.unseen]}
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      testID="chat-view"
      // The list's own layout event also reports its empty view's height, so the viewport is this view's.
      onLayout={({ nativeEvent }) => {
        viewport.current = nativeEvent.layout.height;
        if (engine === 'native') return;
        watch.viewport(nativeEvent.layout.height);
        keepPlace();
      }}
      {...(shown && engine === 'react-native' ? panHandlers : {})}>
      {engine === 'native' ? (
        <>
          <View style={styles.nativeList}>
            <ChatList
              ref={native}
              rows={listed}
              open={opened}
              place={nativePlaces.get(scrollKey) ?? null}
              swipes={shown && swipe !== null && swipe.swipes}
              palette={palette}
              onEvent={onNativeEvent}
              style={styles.fill}>
              {/* The Bottom Slot: native places it after the last row. With no row it fills the view, with what
                  the view says at the top and the Status row at the bottom, as on the React Native list. */}
              <View collapsable={false} style={[styles.slot, column, listed.length === 0 ? styles.slotFills : null]}>
                {listed.length === 0 ? <>{empty}<View style={styles.grow} /></> : null}
                {bottom}
              </View>
            </ChatList>
            {pill}
          </View>
        </>
      ) : (
        <>
          <RowMeasure.Provider value={watch.rowHeight}><FlatList
            ref={list}
            style={placeKept ? null : styles.unseen}
            // The column is padding inside a content as wide as the list: a drag that lands outside the content does
            // not scroll it, so a narrower content would leave the sides of a wide screen still.
            contentContainerStyle={[styles.content, column]}
            inverted
            data={data}
            keyExtractor={(row) => row.key}
            CellRendererComponent={MeasuredCell}
            renderItem={({ item }) => <ChatRowView row={item} open={opened.has(item.key)} actions={actions} palette={palette} />}
            ListHeaderComponentStyle={styles.header}
            ListHeaderComponent={bottom}
            ListEmptyComponent={empty}
            initialNumToRender={SCREENFUL}
            onEndReached={onTop}
            onEndReachedThreshold={1}
            onScroll={onScroll}
            onScrollBeginDrag={({ nativeEvent }) => watch.dragBegin(nativeEvent.contentOffset.y)}
            onScrollEndDrag={({ nativeEvent }) => watch.dragEnd(nativeEvent.contentOffset.y, nativeEvent.velocity?.y ?? 0)}
            onMomentumScrollBegin={({ nativeEvent }) => watch.momentumBegin(nativeEvent.contentOffset.y)}
            onMomentumScrollEnd={({ nativeEvent }) => watch.momentumEnd(nativeEvent.contentOffset.y)}
            onContentSizeChange={(_, height) => {
              content.current = height;
              watch.content(height);
              keepPlace();
            }}
            onViewableItemsChanged={onViewable}
            scrollEventThrottle={32}
            // Scrolled up, a new row must not move what the user reads. While the budget still mounts rows after the saved
            // place, keep-still would move the place by the rows that mount: it waits for them.
            maintainVisibleContentPosition={atBottom || !placeKept || !full ? undefined : { minIndexForVisible: 0 }}
            keyboardDismissMode="none"
            // While an input has the focus, a list takes a button's first tap only to close the keyboard. A card's
            // buttons and its answer sheet (a Modal, still inside the list for touches) must act on the first tap.
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={false}
          /></RowMeasure.Provider>
          {pill}
        </>
      )}
      <WholeEntrySheet whole={whole} palette={palette} />
      <SubAgentsSheet
        listed={subAgentRows}
        count={subAgents}
        visible={listing}
        onOpen={(subagent) => {
          // A sub-agent at any depth is a thread of the Pane's Agent kind.
          if (conversation.agent !== null) toOpen.current = { id: subagent.thread, kind: conversation.agent, title: subagent.title };
          setListing(false);
        }}
        onClose={() => setListing(false)}
        onDismissed={openedFromSheet}
        palette={palette}
      />
    </Animated.View>
  );
}

/**
 * What the Chat View shows while the Agent starts. Past `START_HINT_MS` from
 * its start, it says that the Agent may wait in its terminal, and "Show
 * terminal" becomes the way on. The view keeps waiting: the start can still end.
 */
function Starting({ start, clockOffset, onShowTerminal, palette }: {
  start: AgentStart;
  clockOffset: number;
  onShowTerminal: (() => void) | null;
  palette: TerminalPalette;
}) {
  const [shownAt] = useState(() => systemClock.now());
  // The time is state that the wait's timer moves on, not a clock read in the render, which the React Compiler would keep.
  const [now, setNow] = useState(shownAt);
  const wait = slowStartIn(start, shownAt, now, clockOffset);
  const slow = wait === 0;
  useEffect(() => {
    if (wait === 0) return;
    const timer = systemClock.after(wait, () => setNow(Math.max(now + wait, systemClock.now())));
    return () => systemClock.cancel(timer);
  }, [wait, now]);
  return (
    <View style={styles.starting} testID="chat-starting">
      <View style={styles.loading}>
        <ActivityIndicator size="small" color={palette.dim} />
        <Text style={[styles.empty, { color: palette.dim }]}>{startingLine(start.agent)}</Text>
      </View>
      {slow ? (
        <>
          <Text style={[styles.empty, { color: palette.dim }]} testID="chat-starting-slow">{slowStartLine(start.agent)}</Text>
          {onShowTerminal === null ? null : (
            <Pressable
              onPress={onShowTerminal}
              accessibilityRole="button"
              accessibilityLabel="Show terminal"
              style={[styles.showTerminal, { backgroundColor: palette.foreground }]}
              testID="chat-show-terminal">
              <Text style={[styles.showTerminalText, { color: palette.background }]}>Show terminal</Text>
            </Pressable>
          )}
        </>
      ) : null}
    </View>
  );
}

/** In the place and look of the Scrollback's Jump to latest. */
function NewPill({ text, label = text, palette, appearance, onPress, testID }: {
  text: string;
  label?: string;
  palette: TerminalPalette;
  appearance: 'light' | 'dark';
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={PILL_SLOP}
      style={styles.pill}
      testID={testID}>
      {isGlassEffectAPIAvailable() ? (
        <GlassView pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 999 }]} glassEffectStyle="regular" colorScheme={appearance} isInteractive />
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.background, borderRadius: 999 }]} />
      )}
      <Text style={[styles.pillText, { color: palette.foreground }]}>{text}</Text>
    </Pressable>
  );
}

/** How many of `rows` come after the row `key`: all of them when it is not there, as after a `/clear`. */
function rowsAfter(rows: readonly ChatRow[], key: string | null): number {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.key === key) return rows.length - 1 - i;
  return rows.length;
}

const styles = StyleSheet.create({
  /** The height of the progress line at the top: a spinner and 12 points above and below it. */
  fill: StyleSheet.absoluteFill,
  nativeList: { flex: 1 },
  // Yoga gives the slot its height; native places it. It holds the space under the last row (`ChatListLayout`).
  slot: { position: 'absolute', top: 0, left: 0, right: 0, paddingBottom: 8 },
  slotFills: { minHeight: '100%', paddingTop: 8 },
  grow: { flexGrow: 1 },
  unseen: { opacity: 0 },
  content: { paddingVertical: 8, flexGrow: 1 },
  // The list is inverted, so its header is at the bottom of the screen. It takes the space that rows which do not
  // fill the view leave, so they start at the top, and keeps the Status Row and the cards next to the newest row.
  // The content must not pack its rows to its end (justifyContent 'flex-end'): when a long text row measures again
  // taller after it mounts, the rows that no longer fit go past the content's start, and the newest rows, with a
  // new Pending Message, move under the bottom of the view while the offset stays at 0.
  header: { flexGrow: 1, justifyContent: 'flex-end' },
  empty: { fontSize: 13, textAlign: 'center', padding: 16 },
  pill: {
    position: 'absolute', alignSelf: 'center', bottom: 12,
    flexDirection: 'row', alignItems: 'center', paddingVertical: 7, paddingHorizontal: 14, borderRadius: 999,
  },
  pillText: { fontSize: 13, fontWeight: '600' },
  starting: { alignItems: 'center' },
  loading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16 },
  showTerminal: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 999 },
  showTerminalText: { fontSize: 15, fontWeight: '600' },
});
