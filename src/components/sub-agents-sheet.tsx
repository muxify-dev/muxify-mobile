import { SymbolView } from 'expo-symbols';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { subagentActivityLine, type ListedSubagent } from '@/chat/chat-rows';
import type { Subagent } from '@/chat/conversation';
import type { TerminalPalette } from '@/constants/app-theme';

/** How far each depth of the list moves right, in points. */
const INDENT = 16;

/**
 * The sub-agents that work, as the Host's list says, one row each and a nested one under its parent: its name and
 * title, and what it does now in a Tool group's words. A parent that does not run is dimmed. A tap on one hands it to
 * `onOpen`, which opens its Thread Screen after the sheet closes.
 */
export function SubAgentsSheet({ listed, count, visible, onOpen, onClose, onDismissed, palette }: {
  listed: readonly ListedSubagent[];
  /** How many of them run. */
  count: number;
  visible: boolean;
  onOpen: (subagent: Subagent) => void;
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
            {count === 1 ? '1 sub-agent active' : `${count} sub-agents active`}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Done" hitSlop={8}>
            <Text style={[styles.done, { color: palette.foreground }]}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          {listed.map(({ subagent, depth }) => {
            const live = subagentActivityLine(subagent);
            const now = !subagent.running ? '' : live === null ? 'working' : live.detail === '' ? live.title : `${live.title} · ${live.detail}`;
            const tint = subagent.running ? palette.foreground : palette.dim;
            return (
              <Pressable
                key={subagent.thread}
                onPress={() => onOpen(subagent)}
                accessibilityRole="button"
                accessibilityLabel={[subagent.name, subagent.title, now].filter((part) => part !== '').join(', ')}
                style={[styles.row, { borderColor: palette.grey + '55', marginLeft: INDENT * depth }]}
                testID="sub-agent-row">
                <View style={styles.words}>
                  <Text numberOfLines={1} style={[styles.name, { color: tint }]}>{subagent.name}</Text>
                  {subagent.title === '' ? null : <Text numberOfLines={1} style={[styles.line, { color: tint }]}>{subagent.title}</Text>}
                  {now === '' ? null : <Text numberOfLines={2} style={[styles.line, { color: palette.dim }]}>{now}</Text>}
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
