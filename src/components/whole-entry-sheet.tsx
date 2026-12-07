import * as Clipboard from 'expo-clipboard';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { formatBytes, textPieces } from '@/chat/chat-rows';
import type { Entry } from '@/chat/conversation';
import type { EntryRead } from '@/chat/older-entries';
import type { TerminalPalette } from '@/constants/app-theme';
import { hostReadNotice, noticesOf } from '@/domain/screen-notice';
import { useFailureEvent } from '@/hooks/use-failure-event';
import { useHostRead, type HostReadHandle } from '@/hooks/use-host-read';

import { NoticeLayer } from './notice-layer';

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
      if (read === null || conversation === null) throw new Error('No Host Server to read from');
      const { entries } = await read({ conversation, index, whole: true }, signal);
      return entries.find((entry) => entry.index === index) ?? null;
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
 */
export function WholeEntrySheet({ whole, palette }: { whole: WholeEntry; palette: TerminalPalette }) {
  const { tapped, answer } = whole;
  const shown = answer ?? tapped;
  const pieces = useMemo(() => (shown === null ? [] : textPieces(shown.text, SELECT_PIECE)), [shown]);
  const [copied, setCopied] = useState(false);
  const failure = useFailureEvent(whole.read.error);
  const copy = useCallback(() => {
    if (answer === null) return;
    void Clipboard.setStringAsync(answer.text).then(() => setCopied(true));
  }, [answer]);
  const close = useCallback(() => {
    setCopied(false);
    whole.close();
  }, [whole]);
  if (tapped === null) return null;
  const cut = answer?.clipped ?? null;
  const title = tapped.tool ?? SHEET_TITLES[tapped.role];
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={[styles.sheet, { backgroundColor: palette.background }]} testID="whole-entry-sheet">
        <View style={styles.bar}>
          <Pressable onPress={copy} disabled={answer === null} accessibilityRole="button" accessibilityLabel={copied ? 'Copied' : 'Copy'} hitSlop={8}>
            <Text style={[styles.action, { color: palette.foreground, opacity: answer === null ? 0.4 : 1 }]}>{copied ? 'Copied' : 'Copy'}</Text>
          </Pressable>
          <View style={styles.heading}>
            <Text numberOfLines={1} style={[styles.title, { color: palette.foreground }]}>{title}</Text>
            {tapped.clipped === null ? null : (
              <Text style={[styles.size, { color: palette.dim }]}>{formatBytes(tapped.clipped)}</Text>
            )}
          </View>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Done" hitSlop={8}>
            <Text style={[styles.action, styles.done, { color: palette.foreground }]}>Done</Text>
          </Pressable>
        </View>
        {/* The clipped text still reads while the whole one fails, so a failure is an Event. */}
        <NoticeLayer
          notices={noticesOf(!failure.closed && hostReadNotice({
            key: 'whole-entry', read: whole.read, doing: 'Reading the whole text', failure: 'event', at: failure.at, onClose: failure.close,
          }))}
          dimColor={palette.background}>
        <FlatList
          style={styles.list}
          contentContainerStyle={styles.content}
          data={pieces}
          keyExtractor={(_, i) => String(i)}
          renderItem={({ item }) => (
            <TextInput multiline editable={false} scrollEnabled={false} value={item} style={[styles.mono, { color: palette.foreground }]} testID="whole-entry-piece" />
          )}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={5}
          ListFooterComponent={cut === null ? null : (
            <Text style={[styles.cut, { color: palette.dim }]}>
              {`Too long to show on the phone · ${formatBytes(cut)} in all. Open the Terminal View for the rest.`}
            </Text>
          )}
          testID="whole-entry-text"
        />
        </NoticeLayer>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  heading: { flex: 1, alignItems: 'center' },
  title: { fontSize: 16, fontWeight: '600' },
  size: { fontSize: 12 },
  action: { fontSize: 16 },
  done: { fontWeight: '600' },
  list: { flex: 1 },
  content: { paddingHorizontal: 14, paddingBottom: 32 },
  mono: { fontFamily: 'Menlo', fontSize: 12, lineHeight: 17, padding: 0 },
  cut: { fontSize: 13, paddingVertical: 12 },
});
