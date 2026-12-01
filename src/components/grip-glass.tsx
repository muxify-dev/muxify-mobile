import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { StyleSheet, View } from 'react-native';

import { useSettings } from '@/settings/settings-context';

/**
 * The Grip's clear glass: what the Fan's slots, the Quick actions tiles and
 * the Edge Drawer are drawn on. The caller gets one surface that reads on a
 * white page as well as on the terminal, with white text and symbols over it.
 *
 * It fills its parent, which must clip (`overflow: 'hidden'`) at the same
 * `radius`. Bottom to top it is the glass (a plain fill when the glass API is
 * missing), a dark film that keeps white text readable on a white page, the
 * accent when `lit`, and a 1 pt white rim.
 */
export function GripGlass({ radius, lit = false }: { radius: number; lit?: boolean }) {
  const { appearance, palette } = useSettings();
  return (
    <>
      {isGlassEffectAPIAvailable() ? (
        <GlassView pointerEvents="none" style={styles.fill} glassEffectStyle="clear" colorScheme={appearance} />
      ) : (
        <View pointerEvents="none" style={styles.fill} />
      )}
      <View pointerEvents="none" style={[styles.fill, styles.film]} />
      {lit ? <View pointerEvents="none" style={[styles.fill, { backgroundColor: palette.controlAccent }]} /> : null}
      <View pointerEvents="none" style={[styles.fill, styles.rim, { borderRadius: radius }]} />
    </>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill },
  film: { backgroundColor: 'rgba(0, 0, 0, 0.32)' },
  rim: { borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.55)' },
});
