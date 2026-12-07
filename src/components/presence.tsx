import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated } from 'react-native';

/**
 * Slides a Banner down when `shown` turns true and back up when it turns false.
 * On the way out it keeps its last children, so its words do not change as it leaves.
 */
export function Presence({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(shown);
  const [held, setHeld] = useState<ReactNode>(children);
  const progress = useRef(new Animated.Value(shown ? 1 : 0)).current;

  useEffect(() => {
    if (shown) setHeld(children);
  }, [shown, children]);

  useEffect(() => {
    if (shown) {
      setMounted(true);
      Animated.spring(progress, {
        toValue: 1,
        useNativeDriver: true,
        damping: 20,
        stiffness: 220,
        mass: 0.9,
      }).start();
      return;
    }
    Animated.timing(progress, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setMounted(false);
    });
  }, [shown, progress]);

  if (!mounted) return null;

  return (
    <Animated.View
      pointerEvents={shown ? 'box-none' : 'none'}
      style={{
        opacity: progress,
        transform: [
          {
            translateY: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [-28, 0],
            }),
          },
        ],
      }}>
      {shown ? children : held}
    </Animated.View>
  );
}
