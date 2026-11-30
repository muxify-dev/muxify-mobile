import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { TerminalPalette } from '@/constants/app-theme';

/** What the sheet asks for: the option or the question it answers. */
export interface TextAsk {
  /** The sheet's title: the option's label, or the question. */
  title: string;
  placeholder: string;
  /** The word on Send, such as "Deny". */
  send: string;
  /** Send stays off while the text is empty or only spaces. */
  required: boolean;
}

/**
 * The sheet of an answer that takes text: one field and Send (interaction
 * choice 8). It is not the Composer: the Composer writes into the Pane, and
 * this text goes to the Approval's hook. The text lives in the sheet's own
 * state only, and goes with Send: never to the Log or the Draft store.
 */
export function AnswerTextSheet({ ask, palette, onSend, onCancel }: {
  ask: TextAsk;
  palette: TerminalPalette;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const sends = !ask.required || text.trim() !== '';
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <View style={[styles.sheet, { backgroundColor: palette.background }]} testID="answer-text-sheet">
        <View style={styles.bar}>
          <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={8} testID="approval-text-cancel">
            <Text style={[styles.action, { color: palette.foreground }]}>Cancel</Text>
          </Pressable>
          <Text numberOfLines={2} style={[styles.title, { color: palette.foreground }]}>{ask.title}</Text>
          <Pressable
            onPress={() => { if (sends) onSend(text); }}
            disabled={!sends}
            accessibilityRole="button"
            accessibilityLabel={ask.send}
            accessibilityState={{ disabled: !sends }}
            hitSlop={8}
            testID="approval-text-send">
            <Text style={[styles.action, styles.send, { color: palette.blue, opacity: sends ? 1 : 0.4 }]}>{ask.send}</Text>
          </Pressable>
        </View>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={ask.placeholder}
          placeholderTextColor={palette.dim}
          multiline
          autoFocus
          style={[styles.field, { color: palette.foreground, borderColor: palette.grey }]}
          accessibilityLabel={ask.placeholder}
          testID="approval-text"
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  title: { flex: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  action: { fontSize: 16 },
  send: { fontWeight: '600' },
  field: { marginHorizontal: 16, minHeight: 120, maxHeight: 260, fontSize: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10, textAlignVertical: 'top' },
});
