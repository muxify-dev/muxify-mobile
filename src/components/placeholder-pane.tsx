import { Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';

import type { Placeholder } from '@/domain/pending-action';
import { Fonts } from '@/constants/theme';
import type { Making } from '@/hooks/use-terminal-actions';

export function placeholderLabel(placeholder: Extract<Placeholder, { kind: 'pane' | 'window' }>): string {
  return placeholder.kind === 'window' ? 'New Window' : 'New Pane';
}

function action(label: string, press: () => void) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press} hitSlop={8}>
      <Text style={styles.action}>{label}</Text>
    </Pressable>
  );
}

/** The frame keeps its size when a tap expires or tmux answers. */
export function PlaceholderPane({ placeholder, typed, foreground, dim, background, status }: {
  placeholder: Making['placeholder'];
  typed: string;
  foreground: ColorValue;
  dim: ColorValue;
  background?: ColorValue;
  status?: Making;
}) {
  const name = placeholderLabel(placeholder);
  const failed = status?.progress === 'failed';
  const unknown = status?.progress === 'unknown';
  const waiting = status?.progress === 'waiting';
  const firstWait = waiting && !status.retrying;
  const title = failed ? status.reason : unknown ? 'Not known yet' : firstWait ? `${name} waits` : name;
  const verb = placeholder.kind === 'window' ? 'Opening…' : 'Splitting…';
  const pill = failed ? styles.red : styles.amber;
  const showStatus = !failed && !unknown && !firstWait;
  return (
    <View style={[styles.frame, { backgroundColor: background, borderColor: failed ? '#ff3b30' : '#ff9500' }]}
      pointerEvents="box-none" testID="placeholder-pane">
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.label, { color: foreground }, !showStatus && pill]}>{title}</Text>
      <View style={styles.row} pointerEvents="box-none">
        {unknown ? <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: foreground }}>The app checks when the link is back.</Text> : null}
        {showStatus ? <Text numberOfLines={1} style={[styles.label, pill]}>{waiting ? 'Waiting for link…' : verb}</Text> : null}
        {failed && status.retry ? action('Try again', status.retry) : null}
        {failed || (waiting && status.retrying) ? action('Close', status.close) : null}
      </View>
      {typed === '' ? null : (
        <Text style={[styles.typed, { color: dim }]} numberOfLines={3} testID="placeholder-typed">{typed}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    flex: 1,
    margin: 4,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 8,
    paddingHorizontal: 6,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 2,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, height: 24 },
  action: { fontSize: 14, color: '#007aff', textDecorationLine: 'underline' },
  label: { fontSize: 14, paddingHorizontal: 6, borderRadius: 6, overflow: 'hidden' },
  amber: { backgroundColor: '#ffd9a0', color: '#5c3200' },
  red: { backgroundColor: '#ffc9c5', color: '#7a0a00' },
  typed: { fontFamily: Fonts.mono, fontSize: 14, opacity: 0.7 },
});
