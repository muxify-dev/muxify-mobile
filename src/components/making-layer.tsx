import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { StyleSheet, type GestureResponderEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { systemClock } from '@/lib/clock';
import { createVelocityTracker } from '@/lib/inertia';
import { panAxis, swipeOf } from '@/lib/pan-axis';

/** How far a finger may travel and still be a tap, in points. */
const TAP_SLOP = 10;

/**
 * A loading Pane that fills the Window, over the Pane that was split. A swipe
 * right moves it off to the right and shows what is under it. The touches on
 * it stay on it, because the Pane under it cannot be seen.
 */
export function MakingLayer({ entering, front, width, height, slideMs, onBack, onAhead, children }: {
  entering: ComponentProps<typeof Animated.View>['entering'];
  /** Null: the tap ended, and the layer stays where it is until its row goes. */
  front: boolean | null;
  width: number;
  height: number;
  slideMs: number;
  onBack: () => void;
  onAhead: () => void;
  children: ReactNode;
}) {
  const x = useSharedValue(0);
  const from = useRef({ x: 0, y: 0 });
  const sideways = useRef(createVelocityTracker());
  const slideTo = (to: number) => x.set(withTiming(to, { duration: slideMs, easing: Easing.out(Easing.cubic) }));

  useEffect(() => {
    if (front !== null) x.set(withTiming(front ? 0 : width, { duration: slideMs, easing: Easing.out(Easing.cubic) }));
  }, [front, width, slideMs, x]);

  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const began = ({ nativeEvent }: GestureResponderEvent) => {
    from.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
    sideways.current.clear();
    sideways.current.add(nativeEvent.pageX, systemClock.now());
    return false;
  };
  const travelled = ({ nativeEvent }: GestureResponderEvent) => ({
    dx: nativeEvent.pageX - from.current.x, dy: nativeEvent.pageY - from.current.y,
  });
  const isSideways = (event: GestureResponderEvent) => {
    const { dx, dy } = travelled(event);
    return Math.hypot(dx, dy) > TAP_SLOP && panAxis(dx, dy) === 'horizontal';
  };

  return (
    // It keeps the size it mounted with, as a view with an entering animation does, so the keyboard does not resize it.
    <Animated.View entering={entering} pointerEvents={front === false ? 'none' : 'box-none'}
      accessibilityElementsHidden={front === false} style={[styles.layer, { width, height }]}>
      <Animated.View
        style={[styles.layer, { width, height }, moved]}
        testID="making-layer"
        // The buttons on it take their taps first, and a drag that starts on one is still the swipe.
        onStartShouldSetResponderCapture={began}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponderCapture={isSideways}
        onResponderMove={(event: GestureResponderEvent) => {
          sideways.current.add(event.nativeEvent.pageX, systemClock.now());
          if (isSideways(event)) x.set(Math.max(0, travelled(event).dx));
        }}
        onResponderRelease={(event: GestureResponderEvent) => {
          const { dx } = travelled(event);
          const way = isSideways(event) ? swipeOf(dx, width, sideways.current.velocity(systemClock.now())) : null;
          // What is in front after it moves the layer. When nothing changes, this puts it back.
          slideTo(0);
          if (way === 'right') onBack();
          if (way === 'left') onAhead();
        }}
        onResponderTerminate={() => slideTo(0)}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 0, top: 0 },
});
