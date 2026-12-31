import { Button, ContentUnavailableView, Host, ProgressView, Text, VStack } from '@expo/ui/swift-ui';
import { buttonStyle, foregroundStyle, multilineTextAlignment } from '@expo/ui/swift-ui/modifiers';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { slowStartIn, slowStartLine, startingLine, type AgentStart } from '@/chat/agent-start';
import type { ApprovalAnswers } from '@/chat/answer';
import type { ChatListEvent, LinkAction, SavedPlace } from '@/chat/chat-list-contract';
import { copyMessage, messageEntry, messageGone } from '@/chat/entry-text';
import { activeCounts, chatRows, flattenGroups, groupToolRows, sheetRows, type ChatRow } from '@/chat/chat-rows';
import type { BackgroundTask, ConversationEntries, EntryThread, Subagent } from '@/chat/conversation';
import { emptyConversation, type ConversationState } from '@/chat/conversation-store';
import type { PendingMessage } from '@/chat/pending';
import { useOlderEntries, type EntryRead, type OlderEntries } from '@/chat/older-entries';
import { sayComposerKeys } from '@/composer/say-keys';
import { CHAT_COLOURS } from '@/constants/app-theme';
import { deviceScrollLog } from '@/diagnostics/device-scroll-log';
import { createScrollWatch } from '@/diagnostics/scroll-watch';
import type { InlineNotice } from '@/domain/inline-notice';
import type { ScreenNotice } from '@/domain/screen-notice';
import { useChatStatus } from '@/hooks/use-chat-status';
import { subscribeKeyboard } from '@/hooks/use-keyboard';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';
import type { Raise } from '@/hooks/use-raised-notices';
import { swipeOf } from '@/lib/pan-axis';
import { systemClock } from '@/lib/clock';

import { ApprovalCard } from './approval-card';
import { ChatList, type ChatListHandle } from './chat-list';
import { StatusRow } from './status-row';
import { SubAgentsSheet } from './sub-agents-sheet';
import { useWholeEntry, WholeEntrySheet } from './whole-entry-sheet';

const NO_PENDING: readonly PendingMessage[] = [];

/** The scroll place of each Pane's chat, kept for the process: the Anchor Row and the points into it (rule 4 of ADR 0072). None at the bottom. */
const savedPlaces = new Map<string, SavedPlace>();

/** The widest the rows run: on an iPad they sit in a centred column. */
const READING_COLUMN = 720;

export interface ChatViewProps {
  /** Names the Pane's or thread's chat, for its scroll place. */
  scrollKey: string;
  /** Null until the feed's first answer, for a Pane known to be an Agent's: the view says that the conversation loads. */
  conversation: ConversationState | null;
  /** The Pane's Pending Messages, drawn after the Entries. None on a thread screen. */
  pending?: readonly PendingMessage[];
  /** Rows and the read of older Entries. */
  chat: ChatNotices;
  /** When the Status began: the Status row counts from it. Null for a thread, whose Host sends no Status: it has no Status row. */
  statusSince: number | null;
  /** Set while the Pane's Agent has not reported yet: the view says that it starts, in place of the rows and the Status row. */
  start?: AgentStart | null;
  /** The app's Appearance: the system colours and the glass resolve in it. */
  appearance: 'light' | 'dark';
  /** The Pane Swipe, on a Pane's chat. A thread screen has none. */
  swipe: PaneSwipe | null;
  /** The width a Pane Swipe crosses. */
  width: number;
  /**
   * The height of the screen's bar. The view starts this far above its place, at the top of the screen, and its
   * rows scroll under the glass bar (ADR 0097). The first row and the empty and start states start below the bar.
   */
  barHeight: number;
  /** False while the Terminal View shows: the chat stays mounted, unseen and untouched, so the switch back is at once. */
  shown: boolean;
  /** Reads whole Entries from the Host; null while no Host Server runs. */
  read: EntryRead | null;
  /** Opens a sub-agent's own chat. */
  onOpenThread: (thread: EntryThread) => void;
  /** Opens a link that the user tapped in an Entry's text, as a Phone Tab (ADR 0061). */
  onLink: (url: string) => void;
  /** An item of a link's menu other than Open, which a long press on a link opens (ADR 0100). */
  onLinkAction: (url: string, action: LinkAction) => void;
  /** Where Copy Message says that it copied, or why it could not: the screen's Notes and Events (ADR 0101). */
  raise: Pick<Raise, 'tell' | 'fail'>;
  /** How the Pane's Approval cards answer, and the switch to its Terminal View, which a slow start offers too. Null on a thread screen, which shows no cards. */
  approvals?: { answers: ApprovalAnswers; onToTerminal: () => void; onSheet: (open: boolean) => void } | null;
}

/** What the screen that holds a Chat View says of it, and the read of the page before its first Entry. */
export interface ChatNotices {
  /** The second line of the screen's title, when no other message wants it: a slow or failed read, or a chat that stopped. */
  status: InlineNotice | undefined;
  /** The full reason of a chat that stopped, once the user asks for it, for the screen's `TerminalResultSheet`. */
  stopped: { result: ChatStopped | null; close: () => void };
  /** The rows of the conversation, before the Tool groups. */
  rows: ChatRow[];
  /** The Host's list of the Pane's sub-agents that the rows read: null while the Host sent none. */
  subagents: readonly Subagent[] | null;
  /** The Host's list of the Pane's shells and Monitors that run: null while the Host sent none. */
  tasks: readonly BackgroundTask[] | null;
  older: OlderEntries;
  /** The conversation has no row yet and waits for its first ones, so the view does not say that nothing was said. */
  loading: boolean;
}

type ChatStopped = Extract<ScreenNotice, { kind: 'event' }>;

export function useChatNotices({ chatKey, shown, conversation: held, subagents: paneSubagents, tasks: paneTasks, pending = NO_PENDING, start = null, read, onOlder, onLeave }: {
  /** The chat that the screen holds, or null for none. */
  chatKey: string | null;
  /** The user sees the chat, so its reads can say that they are slow. */
  shown: boolean;
  conversation: ConversationState | null;
  /**
   * The Host's list of the Pane's sub-agents. A sub-agent's chat passes its Pane's, since the Host sends the list only
   * on the Pane's feed. Left out, the conversation's own list.
   */
  subagents?: readonly Subagent[] | null;
  /** The Host's list of the Pane's background tasks, passed with `subagents` for the same reason. */
  tasks?: readonly BackgroundTask[] | null;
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
  const { entries, markers, agent, turns } = conversation;
  const subagents = paneSubagents === undefined ? conversation.subagents : paneSubagents;
  const tasks = paneTasks === undefined ? conversation.tasks : paneTasks;
  const rows = useMemo(() => chatRows({ entries, markers, agent, subagents, turns }, pending), [entries, markers, agent, subagents, turns, pending]);
  const older = useOlderEntries(conversation, read, onOlder);
  const loading = start === null && rows.length === 0 && (held === null || conversation.count > 0);
  const failure = conversation.adapterFailure;
  const [reviewed, setReviewed] = useState<string | null>(null);
  // The chat runs again, or another one shows: the next failure must not open the sheet by itself.
  if (reviewed !== null && (failure === null || !shown || reviewed !== chatKey)) setReviewed(null);
  const status = useChatStatus({ chatKey, shown, read: older, loading, adapter: failure, review: () => setReviewed(chatKey) });
  const result: ChatStopped | null = failure === null || reviewed === null ? null : {
    kind: 'event', key: 'chat-adapter', title: 'The chat stopped', at: 0,
    reason: failure.restarts ? `${failure.reason}\n\nRestarting…` : failure.reason,
    close: { by: 'action', actions: [{ id: 'leave-chat', ...onLeave }] },
  };
  return { status, stopped: { result, close: () => setReviewed(null) }, rows, subagents, tasks, older, loading };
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
 * the Pane Swipe, with the Surface's thresholds. The native list draws the
 * rows and keeps the row the user reads still (ADR 0073).
 *
 * The title of the screen reports a slow or failed read (`ChatNotices.status`), so the rows start right below the bar.
 *
 * While the Agent starts (`start`), it says "Starting …" where the rows go;
 * past 15 s it says that the Agent may wait in its terminal, and offers it.
 *
 * The open Approvals show as cards at the bottom, under the rows and above
 * the Status row, so at the bottom the user sees a card as it comes. Scrolled
 * up, the pill says "Approval waiting ↓" instead of the count of new rows.
 * They are the list's Bottom Slot (D3 of ADR 0072), with Starting and
 * "Nothing said yet", so a card that comes does not move the rows.
 */
export function ChatView({
  scrollKey, conversation: held, pending = NO_PENDING, chat, statusSince, start = null, appearance, swipe, width, barHeight, shown, read, onOpenThread, onLink, onLinkAction, raise,
  approvals = null,
}: ChatViewProps) {
  const conversation = held ?? emptyConversation;
  const { clockOffset } = conversation;
  const { rows: logical, older } = chat;
  // The rows with each run of tool rows as one Tool group. An open group's members join the list after it.
  const rows = useMemo(() => groupToolRows(logical), [logical]);
  // The Host's lists of the sub-agents at every depth and of the tasks that run: the Status row counts them, and its sheet lists them.
  const active = useMemo(() => activeCounts(chat.subagents, chat.tasks), [chat.subagents, chat.tasks]);
  const anyActive = active.subagents + active.shells + active.monitors > 0;
  const sheet = useMemo(() => sheetRows(chat.subagents, chat.tasks), [chat.subagents, chat.tasks]);
  const [listing, setListing] = useState(false);
  // The last sub-agent or task ended: the sheet has nothing to list and must not come back with the next one.
  if (listing && !anyActive) setListing(false);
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
  // The scroll watch counts the rows from the newest.
  const newestFirst = useMemo(() => listed.slice().reverse(), [listed]);
  // The native list opens at the saved place before its first frame, and says when it is not at the bottom.
  const [atBottom, setAtBottom] = useState(true);
  const offset = useRef(0);
  // The newest row the user saw at the bottom: the rows after it are "new", and an older page before it is not.
  const newestKey = rows.at(-1)?.key ?? null;
  const [seenKey, setSeenKey] = useState(newestKey);
  if (atBottom && seenKey !== newestKey) setSeenKey(newestKey);
  const unseen = atBottom ? 0 : rowsAfter(rows, seenKey);
  const native = useRef<ChatListHandle>(null);

  // What the Log says about this view's scrolling while Scroll logging is on. It decides and moves nothing.
  const watch = useMemo(() => createScrollWatch(`chat ${scrollKey}`, deviceScrollLog(), systemClock), [scrollKey]);
  useEffect(() => {
    watch.mounted(0);
    return () => watch.unmounted(offset.current);
  }, [watch]);
  useEffect(() => subscribeKeyboard((snapshot) => watch.keyboard(snapshot.software?.height ?? null)), [watch]);
  useEffect(() => watch.bottom(atBottom), [watch, atBottom]);
  useEffect(() => {
    watch.rows(newestFirst.map((row) => row.key));
  }, [watch, newestFirst]);
  // A new row is the suspect of the Composer that takes no letters: the App Log says who holds the keys after one.
  const rowKeys = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = rowKeys.current;
    const next = new Set(newestFirst.map((row) => row.key));
    rowKeys.current = next;
    if (before === null || (before.size === next.size && [...next].every((key) => before.has(key)))) return;
    sayComposerKeys('new rows');
  }, [newestFirst]);
  const toBottom = useCallback((who: string) => {
    watch.programmatic(who);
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

  // Native decides the drag's axis (D5) and sends a horizontal one here.
  const swiping = useRef(false);
  const onListSwipe = ({ phase, dx, velocity }: Extract<ChatListEvent, { type: 'swipe' }>) => {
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
  const onListEvent = (event: ChatListEvent) => {
    switch (event.type) {
      case 'atBottom':
        setAtBottom(event.atBottom);
        if (event.atBottom) savedPlaces.delete(scrollKey);
        return;
      case 'place':
        savedPlaces.set(scrollKey, event.place);
        return;
      case 'scroll':
        offset.current = event.offset;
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
        onListSwipe(event);
        return;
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
        if (entry !== undefined) whole.open(entry);
        return;
      }
      case 'link':
        onLink(event.url);
        return;
      case 'linkAction':
        onLinkAction(event.url, event.action);
        return;
      // The edit menu of a selection in a message: the whole Entry, copied or in the Show all sheet to select in.
      case 'entryAction': {
        const entry = messageEntry(conversation.entries, event.key);
        if (entry === null) messageGone(event.key, raise);
        else if (event.action === 'copy') copyMessage(entry, { conversation: conversation.id, read }, raise);
        else whole.open(entry);
        return;
      }
      // An older page comes above the Anchor Row, and native holds it still (rule 3).
      case 'topReached':
        older.more();
        return;
      // `ChatList` answers it.
      case 'resync':
      case 'refused':
        return;
    }
  };

  const offsetX = swipe?.offset;
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: offsetX === undefined ? 0 : offsetX.get() }] }));
  const loading = chat.loading;

  const statusRow = statusSince === null || start !== null ? null : (
    <StatusRow agent={conversation.agent} status={conversation.status} autoReview={conversation.autoReview} since={statusSince} clockOffset={clockOffset} active={active} onActive={() => setListing(true)} />
  );
  // What the bottom of the list holds after the rows: the open Approvals and the Status row. With no row, what the
  // view says in their place comes before them.
  const bottom = (
    <>
      {approvals === null ? null : conversation.approvals.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} answers={approvals.answers} onToTerminal={approvals.onToTerminal} onSheet={approvals.onSheet} onLink={onLink} />
      ))}
      {statusRow}
    </>
  );
  const empty = start !== null
    ? <Starting start={start} clockOffset={clockOffset} onShowTerminal={approvals?.onToTerminal ?? null} appearance={appearance} />
    : loading ? null : (
      <Host matchContents={{ vertical: true }} colorScheme={appearance} style={styles.native}>
        <ContentUnavailableView
          title="Nothing said yet"
          systemImage="bubble.left.and.bubble.right"
          description="What you and the Agent say shows here."
          testID="chat-empty"
        />
      </Host>
    );
  // The rows run in a centred column on a screen wider than it.
  const column = { paddingHorizontal: Math.max(0, (width - READING_COLUMN) / 2) };
  // Off the end there is always a way back: a round ↓ that grows into what came while the user read.
  const pill = atBottom ? null : cards ? (
    <NewPill text="Approval waiting ↓" appearance={appearance} onPress={() => toBottom('approval pill')} testID="chat-approval-waiting" />
  ) : unseen > 0 ? (
    <NewPill text={`↓ ${unseen} new`} label={`${unseen} new`} appearance={appearance} onPress={() => toBottom('new pill')} testID="chat-new" />
  ) : (
    <NewPill text="↓" label="Jump to the end" appearance={appearance} onPress={() => toBottom('end button')} testID="chat-end" />
  );

  return (
    <Animated.View
      style={[styles.fill, { top: -barHeight, backgroundColor: CHAT_COLOURS.background }, slide, shown ? null : styles.unseen]}
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      testID="chat-view">
      <View style={styles.list}>
        <ChatList
          ref={native}
          rows={listed}
          open={opened}
          place={savedPlaces.get(scrollKey) ?? null}
          swipes={shown && swipe !== null && swipe.swipes}
          topInset={barHeight}
          shown={shown}
          onEvent={onListEvent}
          style={styles.fill}>
          {/* The Bottom Slot: native places it after the last row. With no row it fills the view, with what
              the view says at the top and the Status row at the bottom. */}
          <View collapsable={false} style={[styles.slot, column, listed.length === 0 ? [styles.slotFills, { paddingTop: barHeight + 8 }] : null]}>
            {listed.length === 0 ? <>{empty}<View style={styles.grow} /></> : null}
            {bottom}
          </View>
        </ChatList>
        {pill}
      </View>
      <WholeEntrySheet whole={whole} />
      <SubAgentsSheet
        rows={sheet}
        active={active}
        visible={listing}
        onOpen={(subagent) => {
          // A sub-agent at any depth is a thread of the Pane's Agent kind.
          if (conversation.agent !== null) toOpen.current = { id: subagent.thread, kind: conversation.agent, title: subagent.title };
          setListing(false);
        }}
        onClose={() => setListing(false)}
        onDismissed={openedFromSheet}
      />
    </Animated.View>
  );
}

/**
 * What the Chat View shows while the Agent starts. Past `START_HINT_MS` from
 * its start, it says that the Agent may wait in its terminal, and "Show
 * terminal" becomes the way on. The view keeps waiting: the start can still end.
 */
function Starting({ start, clockOffset, onShowTerminal, appearance }: {
  start: AgentStart;
  clockOffset: number;
  onShowTerminal: (() => void) | null;
  appearance: 'light' | 'dark';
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
    <Host matchContents={{ vertical: true }} colorScheme={appearance} style={styles.native} testID="chat-starting">
      <VStack spacing={12}>
        <ProgressView>
          <Text>{startingLine(start.agent)}</Text>
        </ProgressView>
        {slow ? (
          <Text testID="chat-starting-slow" modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' }), multilineTextAlignment('center')]}>
            {slowStartLine(start.agent)}
          </Text>
        ) : null}
        {slow && onShowTerminal !== null ? (
          <Button label="Show terminal" onPress={onShowTerminal} modifiers={[buttonStyle('glass')]} testID="chat-show-terminal" />
        ) : null}
      </VStack>
    </Host>
  );
}

/**
 * The way back to the end, centred over the Composer in the glass of the Scrollback's Jump to latest. With one
 * arrow it is a circle, and with a longer text it grows into a lozenge.
 */
function NewPill({ text, label = text, appearance, onPress, testID }: {
  text: string;
  label?: string;
  appearance: 'light' | 'dark';
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.pill}
      testID={testID}>
      {isGlassEffectAPIAvailable() ? (
        <GlassView pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 999 }]} glassEffectStyle="regular" colorScheme={appearance} isInteractive />
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: CHAT_COLOURS.card, borderRadius: 999 }]} />
      )}
      <NativeText style={[styles.pillText, { color: CHAT_COLOURS.label }]}>{text}</NativeText>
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
  list: { flex: 1 },
  // Yoga gives the slot its height; native places it. It holds the space under the last row (`ChatListLayout`).
  slot: { position: 'absolute', top: 0, left: 0, right: 0, paddingBottom: 8 },
  // With no row, the slot fills the view, and its top padding holds what it says below the bar.
  slotFills: { minHeight: '100%' },
  grow: { flexGrow: 1 },
  unseen: { opacity: 0 },
  // What the view says in place of the rows: a SwiftUI Host as wide as the column, as high as what it says.
  native: { alignSelf: 'stretch', padding: 16 },
  // 44 points, the size iOS asks for: with one arrow it is a circle.
  pill: {
    position: 'absolute', alignSelf: 'center', bottom: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    minWidth: 44, height: 44, paddingHorizontal: 16, borderRadius: 999,
  },
  pillText: { fontSize: 15, fontWeight: '600' },
});
