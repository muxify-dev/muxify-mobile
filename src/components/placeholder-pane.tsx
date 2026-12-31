import { Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';

import type { Placeholder } from '@/domain/pending-action';
import { PaneLoading, type PaneAnimation } from '@/components/pane-loading';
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

/**
 * The place of a Pane or Window that tmux has not made yet. It has the loading
 * animation of a Session switch, and words only when the wait is not a plain
 * one: no link, no answer or a refusal. It keeps its size when a tap expires or
 * tmux answers.
 */
export function PlaceholderPane({ placeholder, typed, foreground, dim, background, status, animation, accent }: {
  placeholder: Making['placeholder'];
  typed: string;
  foreground: ColorValue;
  dim: ColorValue;
  background?: ColorValue;
  status?: Making;
  animation: PaneAnimation | null;
  /** The colour of the loading animation. */
  accent: ColorValue;
}) {
  const name = placeholderLabel(placeholder);
  const failed = status?.progress === 'failed';
  const unknown = status?.progress === 'unknown';
  const waiting = status?.progress === 'waiting';
  const firstWait = waiting && !status.retrying;
  const words = failed ? status.reason : unknown ? 'Not known yet' : firstWait ? `${name} waits` : waiting ? 'Waiting for link…' : null;
  const verb = placeholder.kind === 'window' ? 'Opening…' : 'Splitting…';
  const pill = failed ? styles.red : styles.amber;
  return (
    <View style={[styles.place, { backgroundColor: background }]} pointerEvents="box-none" testID="placeholder-pane">
      {failed ? null : (
        <View style={styles.picture} pointerEvents="none">
          <PaneLoading animation={animation} color={accent} label={verb} />
        </View>
      )}
      {words === null ? null : (
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.label, pill]}>{words}</Text>
      )}
      {failed || unknown || (waiting && status.retrying) ? (
        <View style={styles.row} pointerEvents="box-none">
          {unknown ? <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: foreground }}>The app checks when the link is back.</Text> : null}
          {failed && status.retry ? action('Try again', status.retry) : null}
          {failed || waiting ? action('Close', status.close) : null}
        </View>
      ) : null}
      {typed === '' ? null : (
        <Text style={[styles.typed, { color: dim }]} numberOfLines={3} testID="placeholder-typed">{typed}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  place: {
    flex: 1,
    paddingHorizontal: 6,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 2,
    overflow: 'hidden',
  },
  picture: { flex: 1, alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20, height: 24 },
  action: { fontSize: 14, color: '#007aff', textDecorationLine: 'underline' },
  label: { fontSize: 14, paddingHorizontal: 6, borderRadius: 6, overflow: 'hidden' },
  amber: { backgroundColor: '#ffd9a0', color: '#5c3200' },
  red: { backgroundColor: '#ffc9c5', color: '#7a0a00' },
  typed: { fontFamily: Fonts.mono, fontSize: 14, opacity: 0.7 },
});
