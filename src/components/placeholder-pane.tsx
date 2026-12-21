import { ActivityIndicator, StyleSheet, Text, View, type ColorValue } from 'react-native';

import type { Placeholder } from '@/domain/pending-action';
import { Fonts } from '@/constants/theme';

/** What a Placeholder says of what it stands for. */
export function placeholderLabel(placeholder: Extract<Placeholder, { kind: 'pane' | 'window' }>): string {
  return placeholder.kind === 'window' ? 'New Window' : 'New Pane';
}

/**
 * The Placeholder of a Pane or a Window that tmux has not made yet (D1, N3): a
 * dashed frame with a spinner and its name, in the slot the Pane will take.
 * `typed` is what the user typed for it meanwhile, dimmed, since it goes to the
 * new Pane when tmux answers. The Pane's own Surface replaces it.
 */
export function PlaceholderPane({ placeholder, typed, foreground, dim }: {
  placeholder: Extract<Placeholder, { kind: 'pane' | 'window' }>;
  typed: string;
  foreground: ColorValue;
  dim: ColorValue;
}) {
  const label = placeholderLabel(placeholder);
  return (
    <View style={[styles.frame, { borderColor: dim }]} testID="placeholder-pane">
      <View style={styles.title}>
        <ActivityIndicator size="small" color={foreground} />
        <Text style={[styles.label, { color: foreground }]}>{label}</Text>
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
    borderRadius: 6,
    padding: 8,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
    overflow: 'hidden',
  },
  title: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontFamily: Fonts.mono, fontSize: 14 },
  typed: { fontFamily: Fonts.mono, fontSize: 14, opacity: 0.7 },
});
