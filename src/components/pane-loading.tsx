import { useMemo, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View, type ColorValue } from 'react-native';

import { systemClock, type Timer } from '@/lib/clock';
import { createLoadingAnimation } from '@/tmux/native-control';

export type PaneAnimation = ReturnType<typeof sequence>;

/** A switch owns one choice. Only Panes that show it need to render on each tick. */
export function usePaneLoading(visible: boolean | symbol): PaneAnimation | null {
  return useMemo(() => visible ? sequence() : null, [visible]);
}

function sequence() {
  const animation = createLoadingAnimation();
  const listeners = new Set<() => void>();
  let snapshot = { elapsed: 0, reduced: true };
  let start: number | null = null;
  let stop: () => void;

  function run() {
    start ??= systemClock.now();
    const since = start;
    let timer: Timer | null = null;
    let initial = true;
    function tick(reduced: boolean) {
      systemClock.cancel(timer);
      snapshot = { elapsed: Math.max(0, systemClock.now() - since), reduced };
      timer = systemClock.after(reduced ? 400 : 50, () => tick(reduced));
      listeners.forEach((notify) => notify());
    }
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      initial = false;
      tick(reduced);
    });
    tick(snapshot.reduced);
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (initial && reduced !== snapshot.reduced) tick(reduced);
    });
    return () => {
      initial = false;
      subscription.remove();
      systemClock.cancel(timer);
    };
  }

  return {
    animation,
    current: () => snapshot,
    subscribe(notify: () => void) {
      listeners.add(notify);
      if (listeners.size === 1) stop = run();
      return () => {
        listeners.delete(notify);
        if (!listeners.size) stop();
      };
    },
  };
}

interface PaneLoadingProps {
  animation: PaneAnimation | null;
  color: ColorValue;
}

export function PaneLoading({ animation, color }: PaneLoadingProps) {
  return animation ? <Frame sequence={animation} color={color} /> : null;
}

function Frame({ sequence, color }: { sequence: PaneAnimation; color: ColorValue }) {
  const { elapsed, reduced } = useSyncExternalStore(sequence.subscribe, sequence.current);
  const [grid, setGrid] = useState({ columns: 0, rows: 0 });
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Reading the Pane"
      pointerEvents="none"
      style={styles.center}
      onLayout={({ nativeEvent: { layout } }) => {
        setGrid({ columns: Math.floor(layout.width / 7.5), rows: Math.floor(layout.height / lineHeight) });
      }}>
      <Text allowFontScaling={false} style={[styles.frame, { color }]}>
        {sequence.animation.frame(elapsed, grid.columns, grid.rows, reduced)}
      </Text>
    </View>
  );
}

const lineHeight = 15;
const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  frame: { fontFamily: 'Menlo', fontSize: 12, lineHeight },
});
