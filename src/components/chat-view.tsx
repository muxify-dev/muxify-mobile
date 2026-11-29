import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View,
  type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { chatRows, type ChatRow } from '@/chat/chat-rows';
import type { ConversationState } from '@/chat/conversation-store';
import type { TerminalPalette } from '@/constants/app-theme';
import { SCREENFUL, useRowBudget } from '@/hooks/use-row-budget';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';
import { createVelocityTracker } from '@/lib/inertia';
import { panAxis, swipeOf } from '@/lib/pan-axis';
import { startsAtBackEdge } from '@/navigation/back-swipe';

import { ChatRowView, StatusRow } from './chat-rows';

interface Point { x: number; y: number }

/** The scroll place of each Pane's chat, in points from the newest row, kept for the process. */
const scrollPlaces = new Map<string, number>();

/** A chat counts as at the bottom within this many points of the newest row. */
const AT_BOTTOM = 48;
/** The widest the rows run: on an iPad they sit in a centred column. */
const READING_COLUMN = 720;
/** A horizontal drag is a Pane Swipe after this many points. */
const DRAG_SLOP = 10;
const PILL_SLOP = { top: 8, bottom: 8, left: 12, right: 12 };

export interface ChatViewProps {
  /** Names the Pane's chat, for its scroll place. */
  scrollKey: string;
  conversation: ConversationState;
  /** When the Status began: the Status row counts from it. */
  statusSince: number;
  palette: TerminalPalette;
  appearance: 'light' | 'dark';
  swipe: PaneSwipe;
  /** The width a Pane Swipe crosses. */
  width: number;
  /** False while the Terminal View shows: the chat stays mounted, unseen and untouched, so the switch back is at once. */
  shown: boolean;
}

/**
 * The Chat View: a Pane's Agent conversation, read only, in the Surface's
 * place. Rows that do not fill the view start at the top, as on the Mac. A
 * longer chat opens at its newest row, and the view stays there while the
 * user is. Scrolled up, a "↓ N new" pill says what came and takes the user
 * back. A horizontal drag is the Pane Swipe, with the Surface's thresholds.
 * It mounts one screenful of rows and the rest a few at a time (ADR 0041).
 */
export function ChatView({ scrollKey, conversation, statusSince, palette, appearance, swipe, width, shown }: ChatViewProps) {
  const { entries, markers } = conversation;
  const rows = useMemo(() => chatRows({ entries, markers }), [entries, markers]);
  // The list is inverted: its first item is the newest row, drawn at the bottom.
  const newestFirst = useMemo(() => rows.slice().reverse(), [rows]);
  const { budget, more } = useRowBudget(newestFirst.length);
  const data = useMemo(() => newestFirst.slice(0, budget), [newestFirst, budget]);

  const [place] = useState(() => scrollPlaces.get(scrollKey) ?? 0);
  const [atBottom, setAtBottom] = useState(place < AT_BOTTOM);
  const offset = useRef(place);
  // How many rows the user has seen at the bottom: what comes after is "new".
  const [seenRows, setSeenRows] = useState(rows.length);
  if (atBottom && seenRows !== rows.length) setSeenRows(rows.length);
  const unseen = atBottom ? 0 : Math.max(0, rows.length - seenRows);
  const list = useRef<FlatList<ChatRow>>(null);
  useEffect(() => () => void scrollPlaces.set(scrollKey, offset.current), [scrollKey]);

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
    setAtBottom(offset.current < AT_BOTTOM);
  }, []);
  const toBottom = useCallback(() => list.current?.scrollToOffset({ offset: 0, animated: true }), []);

  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((key: string) => setOpened((now) => {
    const next = new Set(now);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);

  // The drag is the Pane Swipe's, taken before the list scrolls it; a vertical drag stays the list's.
  const from = useRef<Point | null>(null);
  const sideways = useRef(createVelocityTracker());
  const dragOf = ({ nativeEvent }: GestureResponderEvent) => {
    const start = from.current ?? { x: nativeEvent.pageX, y: nativeEvent.pageY };
    return { dx: nativeEvent.pageX - start.x, dy: nativeEvent.pageY - start.y };
  };
  const panHandlers = {
    onStartShouldSetResponderCapture: ({ nativeEvent }: GestureResponderEvent) => {
      from.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
      sideways.current.clear();
      sideways.current.add(nativeEvent.pageX, Date.now());
      return false;
    },
    onMoveShouldSetResponderCapture: (event: GestureResponderEvent) => {
      const { dx, dy } = dragOf(event);
      return swipe.swipes && !swipe.isTransitioning() && Math.abs(dx) > DRAG_SLOP && panAxis(dx, dy) === 'horizontal' &&
        !startsAtBackEdge(from.current?.x ?? Infinity, dx);
    },
    onResponderTerminationRequest: () => false,
    onResponderMove: (event: GestureResponderEvent) => {
      sideways.current.add(event.nativeEvent.pageX, Date.now());
      swipe.drag(dragOf(event).dx, width, true);
    },
    onResponderRelease: (event: GestureResponderEvent) => {
      const direction = swipeOf(dragOf(event).dx, width, sideways.current.velocity(Date.now()));
      if (direction) swipe.swipe(direction);
      else swipe.cancel();
    },
    onResponderTerminate: () => swipe.cancel(),
  };

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: swipe.offset.get() }] }));
  const loading = rows.length === 0 && conversation.count > 0;

  return (
    <Animated.View
      style={[styles.fill, { backgroundColor: palette.background }, slide, shown ? null : styles.unseen]}
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      testID="chat-view"
      {...(shown ? panHandlers : {})}>
      <FlatList
        ref={list}
        style={styles.column}
        contentContainerStyle={styles.content}
        inverted
        data={data}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => <ChatRowView row={item} open={opened.has(item.key)} onToggle={toggle} palette={palette} />}
        ListHeaderComponent={<StatusRow status={conversation.status} since={statusSince} palette={palette} />}
        ListFooterComponent={loading ? <Loading palette={palette} /> : null}
        ListEmptyComponent={loading ? null : <Text style={[styles.empty, { color: palette.dim }]}>Nothing said yet</Text>}
        initialNumToRender={SCREENFUL}
        onEndReached={more}
        onEndReachedThreshold={1}
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentOffset={{ x: 0, y: place }}
        // Scrolled up, a new row must not move what the user reads.
        maintainVisibleContentPosition={atBottom ? undefined : { minIndexForVisible: 0 }}
        keyboardDismissMode="none"
        showsVerticalScrollIndicator={false}
        removeClippedSubviews={false}
      />
      {unseen > 0 ? <NewPill count={unseen} palette={palette} appearance={appearance} onPress={toBottom} /> : null}
    </Animated.View>
  );
}

function Loading({ palette }: { palette: TerminalPalette }) {
  return (
    <View style={styles.loading} testID="chat-loading">
      <ActivityIndicator size="small" color={palette.dim} />
      <Text style={[styles.empty, { color: palette.dim }]}>Loading the conversation</Text>
    </View>
  );
}

/** In the place and look of the Scrollback's Jump to latest. */
function NewPill({ count, palette, appearance, onPress }: {
  count: number;
  palette: TerminalPalette;
  appearance: 'light' | 'dark';
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${count} new`}
      hitSlop={PILL_SLOP}
      style={styles.pill}
      testID="chat-new">
      {isGlassEffectAPIAvailable() ? (
        <GlassView pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 999 }]} glassEffectStyle="regular" colorScheme={appearance} isInteractive />
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.background, borderRadius: 999 }]} />
      )}
      <Text style={[styles.pillText, { color: palette.foreground }]}>{`↓ ${count} new`}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: StyleSheet.absoluteFill,
  unseen: { opacity: 0 },
  column: { width: '100%', maxWidth: READING_COLUMN, alignSelf: 'center' },
  // The list is inverted, so its end is the top of the screen: rows that do not fill the view start at the top.
  content: { paddingVertical: 8, flexGrow: 1, justifyContent: 'flex-end' },
  empty: { fontSize: 13, textAlign: 'center', padding: 16 },
  loading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16 },
  pill: {
    position: 'absolute', alignSelf: 'center', bottom: 12,
    flexDirection: 'row', alignItems: 'center', paddingVertical: 7, paddingHorizontal: 14, borderRadius: 999,
  },
  pillText: { fontSize: 13, fontWeight: '600' },
});
