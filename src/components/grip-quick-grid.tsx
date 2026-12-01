import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { SymbolView } from 'expo-symbols';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import type { QuickTileItem } from '@/lib/grip-actions';
import { QUICK_CELL, type Frame, type GridTile } from '@/navigation/grip';
import { useSettings } from '@/settings/settings-context';

const INSET = 4;

/**
 * The Quick actions grid: four tiles of clear glass in two rows, as the Fan's
 * slots are circles of it. The caller puts it `top` points down the area its
 * parent fills, over `frame`, which navigation/grip.ts chose. It takes no
 * touch: the finger that opened the Fan stays with the Grip, which lights a
 * tile by where it is, so `lit` says which one is.
 */
export function GripQuickGrid({ frame, top, items, lit }: {
  frame: Frame;
  top: number;
  items: readonly (QuickTileItem | null)[];
  lit: GridTile | null;
}) {
  const opening = useSharedValue(0);
  useEffect(() => {
    opening.set(withTiming(1, { duration: 120 }));
  }, [opening]);
  // Full opacity, as the Fan's slots are: glass under a parent whose opacity is 0 is not drawn.
  const growing = useAnimatedStyle(() => ({ transform: [{ scale: 0.85 + 0.15 * opening.get() }] }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.grid, { left: frame.left, top: frame.top - top, width: frame.right - frame.left, height: frame.bottom - frame.top }, growing]}>
      {items.map((item, index) => item ? <TileView key={index} index={index as GridTile} item={item} lit={lit === index} /> : null)}
    </Animated.View>
  );
}

function TileView({ index, item, lit }: { index: GridTile; item: QuickTileItem; lit: boolean }) {
  const { appearance, palette } = useSettings();
  const lights = lit && !item.dimmed;
  const column = index % 2;
  const row = Math.floor(index / 2);
  return (
    <View
      style={[
        styles.tile,
        { left: column * QUICK_CELL.width + INSET, top: row * QUICK_CELL.height + INSET, opacity: item.dimmed ? 0.45 : 1 },
        lit && styles.lit,
      ]}>
      {isGlassEffectAPIAvailable() ? (
        <GlassView style={styles.fill} glassEffectStyle="clear" colorScheme={appearance} />
      ) : (
        <View style={styles.fill} />
      )}
      {/* A dark film under the symbol and the name, so they read on a white page as well as on the terminal. */}
      <View style={[styles.fill, styles.film]} />
      {lights ? <View style={[styles.fill, { backgroundColor: palette.controlAccent }]} /> : null}
      <View style={[styles.fill, styles.rim]} />
      <View style={styles.content}>
        <SymbolView name={item.symbol} size={22} tintColor="#ffffff" />
        <Text numberOfLines={1} adjustsFontSizeToFit style={styles.title}>{item.title}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { position: 'absolute' },
  tile: {
    position: 'absolute',
    width: QUICK_CELL.width - INSET * 2,
    height: QUICK_CELL.height - INSET * 2,
    borderRadius: 18,
    overflow: 'hidden',
  },
  lit: { transform: [{ scale: 1.05 }] },
  fill: { ...StyleSheet.absoluteFill },
  film: { backgroundColor: 'rgba(0, 0, 0, 0.32)' },
  rim: { borderRadius: 18, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.55)' },
  content: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  title: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
});
