import { createContext, useContext, useEffect, useEffectEvent, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';

import { onScrollPhaseChange } from '@expo/ui/swift-ui/modifiers';

import { touchHold, type Moves } from '@/domain/touch-hold';
import { systemClock } from '@/lib/clock';
import { isOwnChange } from '@/lib/own-writes';

/** Whether a finger is on Home's list, or a scroll that it started still runs. */
const TouchingContext = createContext(false);
export const TouchingProvider = TouchingContext.Provider;

/**
 * What Home knows of the user's touch on its list, for `TouchingProvider`.
 * `handlers` go on a React Native view around the list, and see a finger that
 * rests or taps on it; `scrollPhase` is the modifier of the list's scroll view,
 * and sees a drag and the slide after it until the list stands still.
 */
export function useListTouch() {
  const [fingers, setFingers] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  const count = ({ nativeEvent }: GestureResponderEvent) => setFingers(nativeEvent.touches.length);
  return {
    touching: fingers > 0 || scrolling,
    handlers: { onTouchStart: count, onTouchMove: count, onTouchEnd: count, onTouchCancel: count },
    scrollPhase: onScrollPhaseChange((phase) => setScrolling(phase !== 'idle')),
  };
}

/**
 * `value` as Home draws it: the Host's newest value, kept from the rows under
 * the user's finger (`touchHold`, ADR 0078). Every Host's section reads its
 * Listing through this, so no change from a Host moves a row during a touch
 * or in the 0.5 s after it arrives. A change that follows the user's own write
 * to this Host shows at once.
 */
export function useTouchHold<T>(hostId: string, value: T, { moves, same }: { moves: Moves<T>; same: (a: T, b: T) => boolean }): T {
  const touching = useContext(TouchingContext);
  const [shown, setShown] = useState(value);
  const [hold] = useState(() => touchHold(systemClock, value, setShown, same));
  useEffect(() => () => hold.stop(), [hold]);
  const offer = useEffectEvent((next: T) => {
    if (isOwnChange(hostId)) hold.offerOwn(next);
    else hold.offer(next, moves);
  });
  useEffect(() => offer(value), [value]);
  useEffect(() => hold.touching(touching), [hold, touching]);
  return shown;
}
