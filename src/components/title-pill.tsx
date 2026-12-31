import { StyleSheet, Text, View } from 'react-native';

/** The height of the second line of a title, with a pill or without one, so that the name above it never moves. */
export const TITLE_LINE_HEIGHT = 17;

/**
 * A message in the second line of a screen's title. `text` ends with `action`, the words that a tap does. With `fits`,
 * words that are too long for the title get smaller, so that the action at their end still shows.
 */
export function TitlePill({ text, action, tone, fits = false }: {
  text: string;
  action?: string | null;
  tone: 'busy' | 'problem' | 'info';
  fits?: boolean;
}) {
  return (
    <View style={[styles.pill, { backgroundColor: COLOURS[tone].background }]}>
      <Text numberOfLines={1} adjustsFontSizeToFit={fits} maxFontSizeMultiplier={1.1} style={[styles.text, { color: COLOURS[tone].text }]}>
        {action && text.endsWith(action) ? <>{text.slice(0, -action.length)}<Text style={styles.action}>{action}</Text></> : text}
      </Text>
    </View>
  );
}

const COLOURS = {
  busy: { background: '#ffd9a0', text: '#5c3200' },
  problem: { background: '#ffc9c5', text: '#7a0a00' },
  info: { background: '#cfe3ff', text: '#003a80' },
};

const styles = StyleSheet.create({
  pill: { maxWidth: '100%', borderRadius: 8, paddingHorizontal: 6 },
  text: { fontSize: 13, lineHeight: 16, fontWeight: '600' },
  action: { textDecorationLine: 'underline' },
});
