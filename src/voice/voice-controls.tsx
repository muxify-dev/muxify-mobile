import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';

import type { Appearance } from '@/constants/app-theme';
import { onVoiceLevel } from './device-voice';
import { VOICE_LANGUAGES, type VoiceLanguage } from './voice-typing';

/** How much of the voice each bar shows: the middle ones move most. */
const BARS = [0.45, 0.8, 1, 0.7, 0.4];
const BAR_MIN = 4;
const BAR_MAX = 20;
export const VOICE_BARS_WIDTH = 32;

/** Bars that move with the voice, so that the user sees that the microphone hears. */
export function VoiceBars({ palette }: { palette: Appearance }) {
  const level = useSharedValue(0);
  useEffect(() => onVoiceLevel((next) => { level.value = withTiming(next, { duration: 100 }); }), [level]);
  return (
    <View style={styles.bars} accessible accessibilityLabel="Listening">
      {BARS.map((share, index) => <Bar key={index} share={share} level={level} color={palette.controlAccent} />)}
    </View>
  );
}

function Bar({ share, level, color }: { share: number; level: SharedValue<number>; color: ColorValue }) {
  const height = useAnimatedStyle(() => ({ height: BAR_MIN + (BAR_MAX - BAR_MIN) * share * level.value }));
  return <Animated.View style={[styles.bar, { backgroundColor: color }, height]} />;
}

export const LANGUAGE_NAMES: Record<VoiceLanguage, string> = { ru: 'Russian', en: 'English', es: 'Spanish' };

/** The language that Auto took. A tap on another one writes the same recording again in it. */
export function HeardAs({ language, rewriting, palette, onPick }: {
  language: VoiceLanguage; rewriting: boolean; palette: Appearance; onPick(language: VoiceLanguage): void;
}) {
  return (
    <View style={styles.heard}>
      <Text style={[styles.heardAs, { color: palette.secondaryLabel }]}>Heard as</Text>
      {VOICE_LANGUAGES.map((each) => {
        const selected = each === language;
        return (
          <Pressable key={each} accessibilityRole="button" accessibilityLabel={`Heard as ${LANGUAGE_NAMES[each]}`}
            accessibilityState={{ selected, disabled: rewriting }} disabled={rewriting} onPress={() => onPick(each)} style={styles.language}>
            <View style={[styles.chip, selected && { backgroundColor: palette.rowSurface, borderColor: palette.separator }, rewriting && { opacity: 0.5 }]}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: selected ? palette.toolbarTint : palette.controlAccent }}>{each.toUpperCase()}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, width: VOICE_BARS_WIDTH, height: 38 },
  bar: { width: 3, borderRadius: 1.5 },
  heard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  heardAs: { fontSize: 13, marginRight: 4 },
  language: { minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: 'transparent' },
});
