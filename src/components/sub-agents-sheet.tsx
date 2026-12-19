import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { activeWords, subagentActivityLine, type ActiveCounts, type SheetRow } from '@/chat/chat-rows';
import type { Subagent } from '@/chat/conversation';
import { useSettings } from '@/settings/settings-context';

import { ReactSheet } from './react-sheet';

/** How far each depth of the list moves right, in points. */
const INDENT = 16;

/**
 * What runs, as the Host's lists say, one row each: a sub-agent with its name and title and what it does now in a Tool
 * group's words, and under its owner each shell or Monitor, which opens nothing. A parent that does not run is dimmed.
 * A tap on a sub-agent hands it to `onOpen`, which opens its Thread Screen after the sheet closes.
 *
 * It opens at half height, and pulls up to the full height for a long list.
 */
export function SubAgentsSheet({ rows, active, visible, onOpen, onClose, onDismissed }: {
  rows: readonly SheetRow[];
  /** How many of each run. */
  active: ActiveCounts;
  visible: boolean;
  onOpen: (subagent: Subagent) => void;
  onClose: () => void;
  /** The sheet is gone from the screen: what a tap on a row waited for. */
  onDismissed: () => void;
}) {
  return (
    <ReactSheet isPresented={visible} detents={['medium', 'large']} onClose={onClose} onDismissed={onDismissed}>
      <SubAgentsList rows={rows} active={active} onOpen={onOpen} onClose={onClose} />
    </ReactSheet>
  );
}

/** The sheet's content. It shows the rows as they are now, also while the sheet slides away. */
function SubAgentsList({ rows, active, onOpen, onClose }: {
  rows: readonly SheetRow[];
  active: ActiveCounts;
  onOpen: (subagent: Subagent) => void;
  onClose: () => void;
}) {
  const { sheetPalette: palette } = useSettings();
  return (
    <View style={styles.sheet} testID="sub-agents-sheet">
      <View style={styles.bar}>
        <Text style={[styles.title, { color: palette.primary }]}>
          {activeWords(active)}
        </Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Done" hitSlop={8}>
          <Text style={[styles.done, { color: palette.accent }]}>Done</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.list}>
        {rows.map((row) => {
          if (row.kind === 'task') {
            return (
              <View
                key={`task-${row.task.id}`}
                accessibilityLabel={row.words}
                style={[styles.row, { borderColor: palette.stroke, marginLeft: INDENT * row.depth }]}
                testID="task-row">
                <View style={styles.words}>
                  <Text numberOfLines={2} style={[styles.line, { color: palette.primary }]}>{row.words}</Text>
                </View>
              </View>
            );
          }
          const { subagent, depth } = row;
          const live = subagentActivityLine(subagent);
          const now = !subagent.running ? '' : live === null ? 'working' : live.detail === '' ? live.title : `${live.title} · ${live.detail}`;
          const tint = subagent.running ? palette.primary : palette.secondary;
          return (
            <Pressable
              key={subagent.thread}
              onPress={() => onOpen(subagent)}
              accessibilityRole="button"
              accessibilityLabel={[subagent.name, subagent.title, now].filter((part) => part !== '').join(', ')}
              style={[styles.row, { borderColor: palette.stroke, marginLeft: INDENT * depth }]}
              testID="sub-agent-row">
              <View style={styles.words}>
                <Text numberOfLines={1} style={[styles.name, { color: tint }]}>{subagent.name}</Text>
                {subagent.title === '' ? null : <Text numberOfLines={1} style={[styles.line, { color: tint }]}>{subagent.title}</Text>}
                {now === '' ? null : <Text numberOfLines={2} style={[styles.line, { color: palette.secondary }]}>{now}</Text>}
              </View>
              <SymbolView name="chevron.right" tintColor={palette.secondary} size={11} style={styles.chevron} />
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingTop: 8 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14 },
  title: { fontSize: 17, fontWeight: '600' },
  done: { fontSize: 17, fontWeight: '600' },
  list: { paddingHorizontal: 12, paddingBottom: 32, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10 },
  words: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontWeight: '600' },
  line: { fontSize: 13 },
  chevron: { width: 12, height: 12 },
});
