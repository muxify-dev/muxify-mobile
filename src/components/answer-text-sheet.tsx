import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { CHAT_COLOURS } from '@/constants/app-theme';
import { useSettings } from '@/settings/settings-context';

import { ReactSheet } from './react-sheet';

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
 *
 * It opens at half height, which holds the field over the keyboard, and pulls
 * up to the full height for a long answer. A drag down cancels.
 */
export function AnswerTextSheet({ ask, onSend, onCancel, needsLink }: {
  needsLink?: boolean;
  /** What the open sheet asks for; null while no sheet shows. */
  ask: TextAsk | null;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  return (
    <ReactSheet isPresented={ask !== null} detents={['medium', 'large']} onClose={onCancel}>
      <AnswerText needsLink={needsLink} ask={ask} onSend={onSend} onCancel={onCancel} />
    </ReactSheet>
  );
}

const sameAsk = (a: TextAsk, b: TextAsk) =>
  a.title === b.title && a.placeholder === b.placeholder && a.send === b.send && a.required === b.required;

/** The sheet's content, which mounts with the sheet's open: it keeps the last ask while the sheet slides away. */
function AnswerText({ ask: asked, onSend, onCancel, needsLink }: { needsLink?: boolean; ask: TextAsk | null; onSend: (text: string) => void; onCancel: () => void }) {
  const { sheetPalette: palette } = useSettings();
  const [ask, setAsk] = useState(asked);
  if (asked !== null && (ask === null || !sameAsk(asked, ask))) setAsk(asked);
  const [text, setText] = useState('');
  if (ask === null) return <View />;
  const sends = !needsLink && (!ask.required || text.trim() !== '');
  const label = needsLink ? 'Needs the link' : ask.send;
  return (
    <View style={styles.sheet} testID="answer-text-sheet">
      <View style={styles.bar}>
        <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={8} testID="approval-text-cancel">
          <Text style={[styles.action, { color: palette.accent }]}>Cancel</Text>
        </Pressable>
        <Text numberOfLines={2} style={[styles.title, { color: palette.primary }]}>{ask.title}</Text>
        <Pressable
          onPress={() => { if (sends) onSend(text); }}
          disabled={!sends}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !sends }}
          hitSlop={8}
          testID="approval-text-send">
          <Text style={[styles.action, styles.send, { color: needsLink ? CHAT_COLOURS.destructive : palette.accent, opacity: sends || needsLink ? 1 : 0.4 }]}>{label}</Text>
        </Pressable>
      </View>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={ask.placeholder}
        placeholderTextColor={palette.secondary}
        multiline
        autoFocus
        style={[styles.field, { color: palette.primary, borderColor: palette.stroke, backgroundColor: palette.tile }]}
        accessibilityLabel={ask.placeholder}
        testID="approval-text"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingTop: 8 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  title: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  action: { fontSize: 17 },
  send: { fontWeight: '600' },
  field: { marginHorizontal: 16, minHeight: 120, maxHeight: 260, fontSize: 17, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10, textAlignVertical: 'top' },
});
