import { Stack } from 'expo-router';
import { PlatformColor, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useSettings } from '@/settings/settings-context';

/** The same two lines as the Web View title, even when the words change. */
export function PageStatusTitle({ title, text, tone, onPress, onTitle }: {
  title: string;
  text: string;
  tone: 'busy' | 'problem' | 'info';
  onPress?: () => void;
  onTitle?: () => void;
}) {
  const { palette } = useSettings();
  const { width } = useWindowDimensions();
  const color = tone === 'problem' ? palette.destructive : PlatformColor(tone === 'busy' ? 'systemOrange' : 'systemBlue');
  return (
    <Stack.Title asChild>
      <View style={[styles.lines, { width: width / 2 }]}>
        <Pressable testID="web-view-title" accessibilityLabel="Open Terminal chooser" disabled={!onTitle} onPress={onTitle}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.name, { color: palette.toolbarTint }]} testID="page-title">
            {title}
          </Text>
        </Pressable>
        <Pressable
          testID="page-status"
          style={styles.action}
          accessibilityRole={onPress ? 'button' : 'header'}
          accessibilityLabel={text}
          disabled={!onPress}
          onPress={onPress}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.status, { color }]}>{text}</Text>
        </Pressable>
      </View>
    </Stack.Title>
  );
}

const styles = StyleSheet.create({
  lines: { alignItems: 'center', justifyContent: 'center' },
  action: { width: '100%', alignItems: 'center' },
  name: { fontSize: 15, lineHeight: 18, fontWeight: '600' },
  status: { fontSize: 12, lineHeight: 14, fontWeight: '500' },
});
