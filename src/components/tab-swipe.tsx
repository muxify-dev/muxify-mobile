import { requireNativeView } from 'expo';
import { swipeTick } from 'expo-libghostty';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, View, type NativeSyntheticEvent, type ViewProps } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { systemClock, type Timer } from '@/lib/clock';
import { isPastCommit, swipeOf } from '@/lib/pan-axis';
import { neighbourTab, tabSwipeOffset } from '@/lib/tab-swipe';
import { BACK_EDGE } from '@/navigation/back-swipe';

type TabSwipeEvent = {
  phase: 'began' | 'changed' | 'ended' | 'cancelled';
  /** How far the finger is from where the drag began, in points, signed as it moved. */
  translation: number;
  /** How fast it is going sideways, in points a second. */
  velocity: number;
};

type NativeProps = ViewProps & {
  enabled: boolean;
  backEdge: number;
  onTabSwipe(event: NativeSyntheticEvent<TabSwipeEvent>): void;
};

const NativeTabSwipe: ComponentType<NativeProps> = requireNativeView('TabSwipe');

// The Pane Swipe's: see use-pane-swipe.ts.
const SLIDE = { duration: 180, easing: Easing.out(Easing.cubic) };
const SPRING_BACK = { mass: 1, stiffness: 320, damping: 36 };

const styles = StyleSheet.create({
  fill: { flex: 1 },
  window: { flex: 1, overflow: 'hidden' },
  strip: { flex: 1, flexDirection: 'row' },
  incoming: { position: 'absolute', top: 0, bottom: 0 },
});

/** The strip is in place again: a little past the slide, and the spring back. */
const AT_REST_MS = 600;
/** Long enough for the list that takes the new view's place to draw it, under the tab that covers it. */
const SWAP_MS = 120;

/**
 * A screen's tabs and a swipe between them that starts on `header` or on the
 * screen's bar at the bottom. The rows keep their own swipe actions, and only
 * a drag from the left edge goes back. Past the commit point the phone ticks
 * and `header` gets the tab the swipe goes to, so a segmented control there
 * changes with the tick.
 *
 * Each tab holds Connections and timers, as Home's do, so the screen draws
 * one tab, as it would with no swipe, and a second only from the first touch of
 * a drag until the drag has settled.
 *
 * The tab on show is never moved at rest, so its accessibility frames stay
 * where the list is: a list that mounts while the strip moves keeps the
 * frames of that moment. A drag moves the tab and the one that comes in as
 * one strip. A drag that goes through draws the new tab in its place once the
 * strip has run out, and only then does the strip go back to rest, so no frame
 * shows the old tab again. A tap on the control changes the tab in place, with
 * no slide.
 */
export function TabSwipe<T extends string>({
  tabs,
  tab,
  enabled,
  onSwitch,
  header,
  renderTab,
}: {
  tabs: readonly T[];
  tab: T;
  enabled: boolean;
  onSwitch: (next: T) => void;
  /** What sits above the tab and does not move, given the tab to show as chosen. A swipe on it changes the tab. */
  header: (shown: T) => ReactNode;
  renderTab: (each: T) => ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const toward = useRef<T | null>(null);
  const [shownToward, setShownToward] = useState<T | null>(null);
  const aim = (next: T | null) => {
    toward.current = next;
    setShownToward(next);
  };
  /** The tab coming in, and the side of the strip it waits on: 1 is right of the tab on show. */
  const [incoming, setIncoming] = useState<{ tab: T; side: 1 | -1 } | null>(null);
  /** While a swipe that went through runs out, the tab that the list on show still draws. */
  const [leaving, setLeaving] = useState<T | null>(null);
  const timers = useRef<Timer[]>([]);
  const later = (ms: number, fire: () => void) => {
    timers.current.push(systemClock.after(ms, fire));
  };
  useEffect(() => () => timers.current.forEach((timer) => systemClock.cancel(timer)), []);

  const settle = (next: T | null, side: 1 | -1) => {
    aim(null);
    timers.current.forEach((timer) => systemClock.cancel(timer));
    timers.current = [];
    if (next === null) {
      x.set(withSpring(0, SPRING_BACK));
      later(AT_REST_MS, () => setIncoming(null));
      return;
    }
    setLeaving(tab);
    x.set(withTiming(-side * width, SLIDE));
    onSwitch(next);
    // The list on show draws the new tab where it stands, and then the strip goes back to rest.
    later(SLIDE.duration + 30, () => setLeaving(null));
    later(SLIDE.duration + 30 + SWAP_MS, () => {
      x.set(0);
      setIncoming(null);
    });
  };

  const onTabSwipe = ({ nativeEvent: { phase, translation, velocity } }: NativeSyntheticEvent<TabSwipeEvent>) => {
    if (width <= 0 || leaving !== null) return;
    const side = translation < 0 ? 1 : -1;
    const next = neighbourTab(tabs, tab, translation < 0 ? 'left' : 'right');
    switch (phase) {
      case 'began':
      case 'changed': {
        if (incoming?.tab !== next || incoming?.side !== side) setIncoming(next === null ? null : { tab: next, side });
        x.set(tabSwipeOffset(translation, width, next !== null));
        const past = next !== null && isPastCommit(translation, width) ? next : null;
        if (past !== toward.current) {
          swipeTick();
          aim(past);
        }
        break;
      }
      case 'ended': {
        const direction = swipeOf(translation, width, velocity);
        settle(direction === null ? null : neighbourTab(tabs, tab, direction), direction === 'left' ? 1 : -1);
        break;
      }
      case 'cancelled':
        settle(null, side);
        break;
    }
  };

  const strip = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  return (
    <View style={styles.fill}>
      <NativeTabSwipe enabled={enabled && tabs.length > 1} backEdge={BACK_EDGE} onTabSwipe={onTabSwipe}>
        {header(shownToward ?? tab)}
      </NativeTabSwipe>
      <View style={styles.window} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
        <Animated.View style={[styles.fill, strip]}>
          <View style={styles.fill}>{renderTab(leaving ?? tab)}</View>
          {incoming === null ? null : (
            <View
              style={[styles.incoming, { width, left: incoming.side * width }]}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants">
              {renderTab(incoming.tab)}
            </View>
          )}
        </Animated.View>
      </View>
    </View>
  );
}
