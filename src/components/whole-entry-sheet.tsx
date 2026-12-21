import * as Clipboard from 'expo-clipboard';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { formatBytes, textPieces } from '@/chat/chat-rows';
import type { Entry } from '@/chat/conversation';
import type { EntryRead } from '@/chat/older-entries';
import { hostReadNotice, noticesOf } from '@/domain/screen-notice';
import { useFailureEvent } from '@/hooks/use-failure-event';
import { useHostRead, type HostReadHandle } from '@/hooks/use-host-read';
import { readFailed } from '@/ssh/host-call';
import { useSettings } from '@/settings/settings-context';

import { NoticeLayer } from './notice-layer';
import { ReactSheet } from './react-sheet';

/** The whole Entry that a sheet shows, and its read. */
export interface WholeEntry {
  /** The clipped Entry the user tapped, or null while no sheet shows. */
  tapped: Entry | null;
  /** The Host's answer for `tapped`, once it came. */
  answer: Entry | null;
  read: Pick<HostReadHandle<number, Entry | null>, 'isPending' | 'error' | 'retry'>;
  /** Opens the sheet and asks the Host for the whole Entry, from the tap. */
  open(entry: Entry): void;
  close(): void;
}

/**
 * The read of one whole Entry of `conversation`, owned by the Chat View, so
 * that "Show all" asks from its tap and the sheet shows the progress line in
 * the render of the tap (ADR 0040). Each tap asks once.
 */
export function useWholeEntry(conversation: string | null, read: EntryRead | null): WholeEntry {
  const [tapped, setTapped] = useState<Entry | null>(null);
  const whole = useHostRead<number, Entry | null>({
    read: async (index, signal) => {
      if (read === null || conversation === null) return readFailed(new Error('No Host Server to read from'));
      const end = await read({ conversation, index, whole: true }, signal);
      return end.kind === 'answered' ? { ...end, answer: end.answer.entries.find((entry) => entry.index === index) ?? null } : end;
    },
  });
  const { ask, forget } = whole;
  const open = useCallback((entry: Entry) => {
    setTapped(entry);
    // An Entry the Host did not cut is whole already: there is nothing to read.
    if (entry.clipped !== null) ask(entry.index);
  }, [ask]);
  const close = useCallback(() => {
    forget();
    setTapped(null);
  }, [forget]);
  const answer = tapped === null ? null : tapped.clipped === null ? tapped : whole.dataKey === tapped.index ? (whole.data ?? null) : null;
  return useMemo(
    () => ({ tapped, answer, read: { isPending: whole.isPending, error: whole.error, retry: whole.retry }, open, close }),
    [tapped, answer, whole.isPending, whole.error, whole.retry, open, close],
  );
}

/** A piece of text that a selection can span: the size of a long tool result, as the Host clips it. */
const SELECT_PIECE = 64 * 1024;

const SHEET_TITLES: Record<Entry['role'], string> = {
  user: 'Your message', assistant: 'Answer', tool_call: 'Tool', tool_result: 'Tool',
  command: 'Command', command_output: 'Output', notice: 'Task result',
};

/**
 * A sheet with one whole Entry: the clipped text until the Host's answer
 * comes, then the whole text, with Copy. The text is a read-only text input,
 * which iOS lets the user select a range of, with handles. It is drawn in
 * pieces that a list mounts as they come on screen, so that 1 MB of text
 * never mounts as one view, and a selection spans one piece. A text over the
 * Host's 8 MiB stays cut, and says so.
 *
 * It is for reading a long text, so it opens at the full height. A drag to
 * half height shows the Chat View above it, and a drag down closes it.
 */
export function WholeEntrySheet({ whole }: { whole: WholeEntry }) {
  return (
    <ReactSheet isPresented={whole.tapped !== null} detents={['medium', 'large']} opensAt="large" onClose={whole.close}>
      <WholeEntryText whole={whole} />
    </ReactSheet>
  );
}

/** The sheet's content, which mounts with the sheet's open: it keeps the last Entry while the sheet slides away. */
function WholeEntryText({ whole }: { whole: WholeEntry }) {
  const { sheetPalette: palette } = useSettings();
  const [held, setHeld] = useState({ tapped: whole.tapped, answer: whole.answer });
  if (whole.tapped !== null && (whole.tapped !== held.tapped || whole.answer !== held.answer)) {
    setHeld({ tapped: whole.tapped, answer: whole.answer });
  }
  const { tapped, answer } = held;
  const shown = answer ?? tapped;
  const pieces = useMemo(() => (shown === null ? [] : textPieces(shown.text, SELECT_PIECE)), [shown]);
  const [copied, setCopied] = useState(false);
  const failure = useFailureEvent(whole.read.error);
  const copy = useCallback(() => {
    if (answer === null) return;
    void Clipboard.setStringAsync(answer.text).then(() => setCopied(true));
  }, [answer]);
  if (tapped === null) return <View />;
  const cut = answer?.clipped ?? null;
  const title = tapped.tool ?? SHEET_TITLES[tapped.role];
  return (
    <View style={styles.sheet} testID="whole-entry-sheet">
      <View style={styles.bar}>
        <Pressable onPress={copy} disabled={answer === null} accessibilityRole="button" accessibilityLabel={copied ? 'Copied' : 'Copy'} hitSlop={8}>
          <Text style={[styles.action, { color: palette.accent, opacity: answer === null ? 0.4 : 1 }]}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
        <View style={styles.heading}>
          <Text numberOfLines={1} style={[styles.title, { color: palette.primary }]}>{title}</Text>
          {tapped.clipped === null ? null : (
            <Text style={[styles.size, { color: palette.secondary }]}>{formatBytes(tapped.clipped)}</Text>
          )}
        </View>
        <Pressable onPress={whole.close} accessibilityRole="button" accessibilityLabel="Done" hitSlop={8}>
          <Text style={[styles.action, styles.done, { color: palette.accent }]}>Done</Text>
        </Pressable>
      </View>
      {/* The clipped text still reads while the whole one fails, so a failure is an Event. */}
      <NoticeLayer
        notices={noticesOf(!failure.closed && whole.tapped !== null && hostReadNotice({
          key: 'whole-entry', read: whole.read, doing: 'Reading the whole text', failure: 'event', at: failure.at, onClose: failure.close,
        }))}
        dimColor={palette.sheet}>
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        data={pieces}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item }) => (
          <TextInput multiline editable={false} scrollEnabled={false} value={item} style={[styles.mono, { color: palette.primary }]} testID="whole-entry-piece" />
        )}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        ListFooterComponent={cut === null ? null : (
          <Text style={[styles.cut, { color: palette.secondary }]}>
            {`Too long to show on the phone · ${formatBytes(cut)} in all. Open the Terminal View for the rest.`}
          </Text>
        )}
        testID="whole-entry-text"
      />
      </NoticeLayer>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingTop: 8 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  heading: { flex: 1, alignItems: 'center' },
  title: { fontSize: 17, fontWeight: '600' },
  size: { fontSize: 12 },
  action: { fontSize: 17 },
  done: { fontWeight: '600' },
  list: { flex: 1 },
  content: { paddingHorizontal: 14, paddingBottom: 32 },
  mono: { fontFamily: 'Menlo', fontSize: 12, lineHeight: 17, padding: 0 },
  cut: { fontSize: 13, paddingVertical: 12 },
});
