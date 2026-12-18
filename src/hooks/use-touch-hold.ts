import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, type GestureResponderEvent } from 'react-native';

import { onScrollPhaseChange } from '@expo/ui/swift-ui/modifiers';

import { rowHold, type DescribeRow, type HeldRow, type RowHold, type Waiting } from '@/domain/touch-hold';
import { systemClock, type Timer } from '@/lib/clock';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';

/** How long a slide (a scroll that has let go of the finger) may run with no scroll phase event before it counts as over. */
export const SLIDE_MS = 3000;

/**
 * What Home knows of the user's touch on its list, for `useRowHold`.
 * `handlers` go on a React Native view around the list and the tab swipe
 * (one view that stays, so the end of a touch reaches the view that saw its
 * start), and see a finger that rests or taps on it; `scrollPhase` is the
 * modifier of the list's scroll view, and sees a drag and the slide after it
 * until the list stands still.
 *
 * A touch that never ends must not hold the list for good: the slide clears
 * when SLIDE_MS pass with no scroll phase event, and every finger clears when
 * the app leaves the foreground or Home loses focus. A finger on the glass
 * (`interacting`) has no time limit, since it may rest as long as it likes.
 */
export function useListTouch() {
  const [fingers, setFingers] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  const [slide] = useState(oneTimer);
  const clear = useCallback(() => {
    slide.stop();
    setFingers(0);
    setScrolling(false);
  }, [slide]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') clear();
    });
    return () => subscription.remove();
  }, [clear]);
  useFocusEffect(useCallback(() => clear, [clear]));
  useEffect(() => slide.stop, [slide]);

  const count = ({ nativeEvent }: GestureResponderEvent) => setFingers(nativeEvent.touches.length);
  return {
    touching: fingers > 0 || scrolling,
    handlers: { onTouchStart: count, onTouchMove: count, onTouchEnd: count, onTouchCancel: count },
    scrollPhase: onScrollPhaseChange((phase) => {
      setScrolling(phase !== 'idle');
      if (phase === 'animating' || phase === 'decelerating') slide.start(() => setScrolling(false));
      else slide.stop();
    }),
  };
}

/** A timer that runs at most once at a time: `start` replaces the one that waits. */
function oneTimer() {
  let timer: Timer | null = null;
  return {
    start(fire: () => void) {
      systemClock.cancel(timer);
      timer = systemClock.after(SLIDE_MS, fire);
    },
    stop() {
      systemClock.cancel(timer);
      timer = null;
    },
  };
}

const say = speakingAs(deviceLog(), 'touch-hold');

/**
 * Home's one Touch hold over every Host's rows (ADR 0081): made once, told the
 * order of the Hosts and whether the list is touched. The sections reach it
 * through `RowHoldProvider` and `useHeldRows`.
 */
export function useRowHold<T extends HeldRow>(refresh: (shown: T, newest: T) => T, describe: DescribeRow<T>, hostIds: readonly string[], touching: boolean): RowHold<T> {
  const [hold] = useState(() => {
    const made = rowHold<T>(systemClock, refresh, say, describe);
    made.order(hostIds);
    return made;
  });
  useLayoutEffect(() => hold.order(hostIds), [hold, hostIds]);
  useLayoutEffect(() => hold.touching(touching), [hold, touching]);
  const away = useAway();
  useLayoutEffect(() => hold.away(away), [hold, away]);
  useEffect(() => () => hold.stop(), [hold]);
  return hold;
}

/** Whether Home is off the screen: another screen is over it, or the app is in the background. Order changes apply at once then (ADR 0083). */
function useAway(): boolean {
  const [focused, setFocused] = useState(true);
  const [active, setActive] = useState(true);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  useFocusEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  return !focused || !active;
}

const RowHoldContext = createContext<RowHold<any> | null>(null);
export const RowHoldProvider = RowHoldContext.Provider;

/** What a section knows that decides how its rows reach the hold. */
export interface HeldRowsSource {
  /** False for a view that is not on show (the one on its way in): its rows are drawn as they come. */
  holding: boolean;
  /** The view of Home that the rows belong to: two sections that draw one view share the order that the hold keeps for it. */
  scope: string;
  /** The user's own choices that change the rows: collapse, opened rows, a move. A change in one shows at once. */
  inputs: readonly unknown[];
  /** Goes up when a write of the user to this Host was answered as done; its Listing shows at once. */
  answeredWrites: number;
}

interface Seen {
  inputs: readonly unknown[];
}

/**
 * `rows` as Home draws them: the newest rows, in the order that the Touch hold
 * keeps on screen. A row's content is always the newest; only its place waits.
 * Each section reads its rows through this, so no Host's change moves a row
 * under a finger. `rows` must keep its identity while nothing in it changes
 * (a `useMemo` of the section), since a new array is a new report.
 */
export function useHeldRows<T extends HeldRow>(hostId: string, rows: readonly T[], { holding, scope, inputs, answeredWrites }: HeldRowsSource): readonly T[] {
  const hold = useContext(RowHoldContext) as RowHold<T> | null;
  if (hold === null) throw new Error('useHeldRows needs a RowHoldProvider above it');
  const last = useRef<Seen | null>(null);
  useSyncExternalStore(hold.subscribe, hold.version);

  useLayoutEffect(() => {
    if (!holding) {
      last.current = null;
      return;
    }
    hold.report(hostId, scope, rows, ownChoice(last.current, inputs) ? 'own' : 'host');
    last.current = { inputs };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, hostId, holding, scope, rows, ...inputs]);
  // After the report of the same commit: the Listing that a write brought came before its answer.
  useLayoutEffect(() => {
    if (answeredWrites > 0) hold.adopt(hostId);
  }, [hold, hostId, answeredWrites]);

  return holding ? hold.view(hostId, scope, rows) : rows;
}

/** Whether the user's own choices differ from the ones of the last report. A section with no last report has made no choice: the hold knows a new view by its scope. */
function ownChoice(before: Seen | null, inputs: readonly unknown[]): boolean {
  return before !== null && before.inputs.some((input, at) => !Object.is(input, inputs[at]));
}

/** The order changes that wait behind "N changes · Show", from the hold of Home, and what Show does. */
export function useWaiting(): { waiting: Waiting | null; show: () => void } {
  const hold = useContext(RowHoldContext);
  if (hold === null) throw new Error('useWaiting needs a RowHoldProvider above it');
  useSyncExternalStore(hold.subscribe, hold.version);
  return { waiting: hold.waiting(), show: hold.show };
}

/** Tells the hold that a row is drawn on screen or is not, for the rows that Home's order wait judges by. */
export function useSeen(): (id: string, onScreen: boolean) => void {
  const hold = useContext(RowHoldContext);
  if (hold === null) throw new Error('useSeen needs a RowHoldProvider above it');
  return hold.seen;
}
