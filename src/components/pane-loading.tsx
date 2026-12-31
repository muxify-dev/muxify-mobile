import { Component, type ReactElement, useMemo, useState, useSyncExternalStore } from 'react';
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
    remaining: () => start === null ? 0 : Math.max(0, animation.firstPassMs() - (systemClock.now() - start)),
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

interface PassProps {
  animation: PaneAnimation | null;
  children: ReactElement | null;
  interrupt?: boolean;
}

type PassState = { held: { animation: PaneAnimation; view: ReactElement } | null };

/** Keep only the last loading view. The Session can finish and accept keys underneath it. */
export class LoadingPass extends Component<PassProps, PassState> {
  state: PassState = { held: null };
  private timer: Timer | null = null;

  static getDerivedStateFromProps({ animation, children, interrupt }: PassProps) {
    if (interrupt) return { held: null };
    if (animation && children) return { held: { animation, view: children } };
    return null;
  }

  componentDidUpdate() {
    const { held } = this.state;
    if (!held || this.props.children) {
      systemClock.cancel(this.timer);
      this.timer = null;
    } else if (this.timer === null) {
      const remaining = held.animation.remaining();
      if (!remaining) this.setState({ held: null });
      else this.timer = systemClock.after(remaining, () => this.setState({ held: null }));
    }
  }

  componentWillUnmount() {
    systemClock.cancel(this.timer);
  }

  render() {
    return this.props.children ?? this.state.held?.view ?? null;
  }
}

interface PaneLoadingProps {
  animation: PaneAnimation | null;
  color: ColorValue;
  /** What VoiceOver says of the wait. */
  label?: string;
}

export function PaneLoading({ animation, color, label = 'Reading the Pane' }: PaneLoadingProps) {
  return animation ? <Frame sequence={animation} color={color} label={label} /> : null;
}

function Frame({ sequence, color, label }: { sequence: PaneAnimation; color: ColorValue; label: string }) {
  const [grid, setGrid] = useState({ columns: 0, rows: 0 });
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      pointerEvents="none"
      style={styles.center}
      onLayout={({ nativeEvent: { layout } }) => {
        setGrid({ columns: Math.floor(Math.floor(layout.width) / cellWidth), rows: Math.floor(layout.height / lineHeight) });
      }}>
      {grid.columns > 0 && grid.rows > 0 ? <Picture sequence={sequence} color={color} {...grid} /> : null}
    </View>
  );
}

function Picture({ sequence, color, columns, rows }: {
  sequence: PaneAnimation; color: ColorValue; columns: number; rows: number;
}) {
  const { elapsed, reduced } = useSyncExternalStore(sequence.subscribe, sequence.current);
  const text = sequence.animation.frame(elapsed, columns, rows, reduced);
  const lines = text.split('\n');
  // Reserve every cell, including trailing spaces that Text can omit from its measured width.
  const width = Math.ceil(lines[0].length * cellWidth);
  const height = lines.length * lineHeight;
  return (
    <Text
      allowFontScaling={false}
      numberOfLines={lines.length}
      style={[styles.frame, { color, width, height }]}>
      {text}
    </Text>
  );
}

// Menlo at 12 pt advances 7.2246 pt per cell. Round the whole row up once.
const cellWidth = 7.225;
const lineHeight = 15;
const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  frame: { fontFamily: 'Menlo', fontSize: 12, lineHeight, textAlign: 'left', writingDirection: 'ltr' },
});
