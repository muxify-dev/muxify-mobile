import { SymbolView } from 'expo-symbols';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { threadActivityLine, threadLine, type ThreadRow } from '@/chat/chat-rows';
import type { EntryThread } from '@/chat/conversation';
import type { TerminalPalette } from '@/constants/app-theme';

/**
 * The sub-agents that work, one row each: its name and title, and what it does now in a Tool group's
 * words. A tap on one hands its thread to `onOpen`, which opens its Thread Screen after the sheet closes.
 */
export function SubAgentsSheet({ threads, visible, onOpen, onClose, onDismissed, palette }: {
  threads: readonly ThreadRow[];
  visible: boolean;
  onOpen: (thread: EntryThread) => void;
  onClose: () => void;
  /** The sheet is gone from the screen: what a tap on a row waited for. */
  onDismissed: () => void;
  palette: TerminalPalette;
}) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} onDismiss={onDismissed}>
      <View style={[styles.sheet, { backgroundColor: palette.background }]} testID="sub-agents-sheet">
        <View style={styles.bar}>
          <Text style={[styles.title, { color: palette.foreground }]}>
            {threads.length === 1 ? '1 sub-agent active' : `${threads.length} sub-agents active`}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Done" hitSlop={8}>
            <Text style={[styles.done, { color: palette.foreground }]}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {threads.map((row) => {
            const { name, title } = threadLine(row.call, row.result);
            const live = threadActivityLine(row);
            const now = live === null ? 'working' : live.detail === '' ? live.title : `${live.title} · ${live.detail}`;
            const thread = row.call.thread;
            return (
              <Pressable
                key={row.key}
                onPress={thread === null ? undefined : () => onOpen(thread)}
                accessibilityRole="button"
                accessibilityLabel={[name, title, now].filter((part) => part !== '').join(', ')}
                style={[styles.row, { borderColor: palette.grey + '55' }]}
                testID="sub-agent-row">
                <View style={styles.words}>
                  <Text numberOfLines={1} style={[styles.name, { color: palette.foreground }]}>{name}</Text>
                  {title === '' ? null : <Text numberOfLines={1} style={[styles.line, { color: palette.foreground }]}>{title}</Text>}
                  <Text numberOfLines={2} style={[styles.line, { color: palette.dim }]}>{now}</Text>
                </View>
                <SymbolView name="chevron.right" tintColor={palette.dim} size={11} style={styles.chevron} />
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14 },
  title: { fontSize: 16, fontWeight: '600' },
  done: { fontSize: 16, fontWeight: '600' },
  list: { paddingHorizontal: 12, paddingBottom: 32, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10 },
  words: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: '600' },
  line: { fontSize: 13 },
  chevron: { width: 12, height: 12 },
});
