import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import type { SheetPalette } from '@/constants/app-theme';
import { paneTopologyFrames } from '@/tmux/pane-topology';
import type { Pane } from '@/tmux/tmux-client';

/**
 * `kept` stays on screen and a tap on it opens the Panes picker. `flash`, under
 * the trial that hides the Panes picker, shows for a moment after a Pane switch
 * and takes no touch. See usePaneSwitchFlash.
 */
export type LayoutMapPresentation = 'kept' | 'flash';

/** How long the flashed map takes to come and to go. */
const FADE_MS = 200;

/** What the map claims beyond its own edges, to reach 44pt. */
const MAP_SLOP = { top: 8, bottom: 4, left: 8, right: 10 };

/**
 * The Layout map: the Window's Layout in the top right of the Surface, with
 * the active Pane in the accent colour.
 *
 * With Zoom on, one Pane fills the Window and nothing else says that there
 * are more, or which one this is. The map says both, and it moves with a
 * swipe. With `onPress` it is a button; without, a tap goes to what is under
 * it. The tiles are the Panes picker's own diagram, so the two agree on where
 * a Pane sits.
 */
export function LayoutMap({
  panes,
  palette,
  appearance,
  onPress,
  shown = true,
}: {
  panes: Pane[];
  palette: SheetPalette;
  appearance: 'light' | 'dark';
} & (
  // Kept: always there, and a button.
  | { onPress: () => void; shown?: never }
  // Flashed: mounted all along, so it can fade both ways.
  | { onPress?: never; shown: boolean }
)) {
  const [opacity] = useState(() => new Animated.Value(shown ? 1 : 0));
  useEffect(() => {
    Animated.timing(opacity, { toValue: shown ? 1 : 0, duration: FADE_MS, useNativeDriver: true }).start();
  }, [opacity, shown]);

  const frames = paneTopologyFrames(panes);
  const active = panes.find((pane) => pane.active);
  const label = active ? `Layout map, Pane ${active.index} of ${panes.length}` : 'Layout map';
  const diagram = (
    <>
      {isGlassEffectAPIAvailable() ? (
        // Glass draws nothing under a parent that fades, so it comes and goes by its own effect.
        <GlassView
          pointerEvents="none"
          style={styles.ground}
          glassEffectStyle={{ style: shown ? 'regular' : 'none', animate: true, animationDuration: FADE_MS / 1000 }}
          colorScheme={appearance}
          isInteractive={onPress !== undefined}
        />
      ) : (
        <Animated.View pointerEvents="none" style={[styles.ground, { backgroundColor: palette.sheet, opacity }]} />
      )}
      <Animated.View pointerEvents="none" style={[styles.board, { opacity }]}>
        {panes.map((pane) => {
          const frame = frames.get(pane.index);
          if (!frame) return null;
          return (
            <View
              key={pane.id}
              style={[
                styles.cell,
                {
                  left: `${frame.x * 100}%`,
                  top: `${frame.y * 100}%`,
                  width: `${frame.width * 100}%`,
                  height: `${frame.height * 100}%`,
                },
              ]}>
              <View
                style={[
                  styles.tile,
                  { backgroundColor: pane.active ? palette.accent : palette.tile },
                ]}
              />
            </View>
          );
        })}
      </Animated.View>
    </>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      hitSlop={MAP_SLOP}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.map}
      testID="layout-map">
      {diagram}
    </Pressable>
  ) : (
    <View
      pointerEvents="none"
      accessible={shown}
      accessibilityElementsHidden={!shown}
      accessibilityLabel={shown ? label : undefined}
      style={styles.map}
      testID={shown ? 'layout-map' : undefined}>
      {diagram}
    </View>
  );
}

const styles = StyleSheet.create({
  map: {
    position: 'absolute',
    top: 8,
    right: 10,
    width: 54,
    height: 40,
  },
  ground: {
    ...StyleSheet.absoluteFill,
    borderRadius: 7,
  },
  board: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    right: 3,
  },
  cell: {
    position: 'absolute',
    padding: 0.75,
  },
  tile: {
    flex: 1,
    borderRadius: 2,
  },
});
