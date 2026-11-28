import { SymbolView, type SFSymbol } from 'expo-symbols';
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  formatBytes, MARKER_TEXT, statusLine, textBytes, toolSummary, type ChatRow,
} from '@/chat/chat-rows';
import type { AgentStatus, Entry } from '@/chat/conversation';
import type { TerminalPalette } from '@/constants/app-theme';

import { ChatMarkdown } from './chat-markdown';

/** The rows of the Chat View, drawn in the terminal Theme's colours. */
export interface RowStyle {
  palette: TerminalPalette;
}

const STATUS_SYMBOL: Record<AgentStatus, SFSymbol> = {
  working: 'arrow.triangle.2.circlepath',
  blocked: 'hand.raised.fill',
  done: 'checkmark.circle.fill',
  failed: 'xmark.octagon.fill',
};

/** A row, closed or open. `open` is the user's tap on a tool row. */
export const ChatRowView = memo(function ChatRowView({ row, open, onToggle, palette }: RowStyle & {
  row: ChatRow;
  open: boolean;
  onToggle: (key: string) => void;
}) {
  switch (row.kind) {
    case 'user':
      return <UserBubble entry={row.entry} palette={palette} />;
    case 'assistant':
      return (
        <View style={styles.assistant}>
          <ChatMarkdown text={row.entry.text} palette={palette} />
          <Clipped entry={row.entry} palette={palette} />
        </View>
      );
    case 'tool':
    case 'thread':
      return <ToolRow row={row} open={open} onToggle={onToggle} palette={palette} />;
    case 'marker':
      return <MarkerLine text={MARKER_TEXT[row.marker]} palette={palette} />;
  }
}, (was, now) => was.open === now.open && was.palette === now.palette && sameRow(was.row, now.row));

/** A row that draws the same as before: the same Entries, since an Entry never changes under its index. */
function sameRow(a: ChatRow, b: ChatRow): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if ((a.kind === 'tool' || a.kind === 'thread') && (b.kind === 'tool' || b.kind === 'thread')) {
    return a.call === b.call && a.result === b.result;
  }
  if ('entry' in a && 'entry' in b) return a.entry === b.entry;
  return true;
}

function UserBubble({ entry, palette }: { entry: Entry; palette: TerminalPalette }) {
  return (
    <View style={styles.userLane}>
      <View style={[styles.bubble, { backgroundColor: palette.grey + '40' }]}>
        <Text selectable style={[styles.text, { color: palette.foreground }]}>{entry.text}</Text>
        <Clipped entry={entry} palette={palette} />
      </View>
    </View>
  );
}

/** A text the Host cut: the full size, so the cut is no surprise. Reading the whole Entry comes later. */
function Clipped({ entry, palette }: { entry: Entry; palette: TerminalPalette }) {
  if (entry.clipped === null) return null;
  return <Text style={[styles.dim, { color: palette.dim }]}>{`Cut short · ${formatBytes(entry.clipped)} in all`}</Text>;
}

function ToolRow({ row, open, onToggle, palette }: RowStyle & {
  row: Extract<ChatRow, { kind: 'tool' | 'thread' }>;
  open: boolean;
  onToggle: (key: string) => void;
}) {
  const name = row.kind === 'thread' ? row.call.thread?.title ?? '' : (row.call?.tool ?? 'Tool');
  const summary = row.call === null ? '' : toolSummary(row.call.text);
  const size = row.result === null ? null : formatBytes(textBytes(row.result));
  const thread = row.kind === 'thread';
  const body = (
    <>
      <View style={styles.toolHead}>
        <SymbolView
          name={thread ? 'person.2' : open ? 'chevron.down' : 'chevron.right'}
          tintColor={palette.dim}
          size={11}
          style={styles.chevron}
        />
        <Text numberOfLines={1} style={[styles.toolName, { color: palette.foreground }]}>{thread ? `Sub-agent · ${name}` : name}</Text>
        {summary === '' || thread ? null : (
          <Text numberOfLines={1} style={[styles.toolSummary, { color: palette.dim }]}>{summary}</Text>
        )}
        <Text style={[styles.toolSize, { color: palette.dim }]}>{size ?? 'running'}</Text>
      </View>
      {open && !thread ? (
        <View style={styles.toolBody}>
          {row.call === null ? null : <Text selectable style={[styles.mono, { color: palette.dim }]}>{row.call.text}</Text>}
          {row.result === null ? null : (
            <Text selectable style={[styles.mono, { color: palette.foreground }]}>{row.result.text}</Text>
          )}
          {row.result?.clipped == null ? null : (
            <Text style={[styles.dim, { color: palette.dim }]}>{`Cut short · ${formatBytes(row.result.clipped)} in all`}</Text>
          )}
        </View>
      ) : null}
    </>
  );
  const frame = [styles.tool, { borderColor: palette.grey + '55' }];
  // A thread row opens nothing until a thread screen exists.
  if (thread) return <View style={frame} accessible accessibilityLabel={`Sub-agent ${name}`}>{body}</View>;
  return (
    <Pressable
      style={frame}
      onPress={() => onToggle(row.key)}
      accessibilityRole="button"
      accessibilityLabel={`${name} ${summary}${size === null ? ', running' : `, ${size}`}`}
      accessibilityState={{ expanded: open }}>
      {body}
    </Pressable>
  );
}

function MarkerLine({ text, palette }: { text: string; palette: TerminalPalette }) {
  return (
    <View style={styles.marker} accessible accessibilityLabel={text}>
      <View style={[styles.rule, { backgroundColor: palette.grey + '66' }]} />
      <Text style={[styles.markerText, { color: palette.dim }]}>{text}</Text>
      <View style={[styles.rule, { backgroundColor: palette.grey + '66' }]} />
    </View>
  );
}

/** The last row: the Status with its mark, and the time since it changed, that ticks while it shows. */
export function StatusRow({ status, since, palette }: { status: AgentStatus | null; since: number; palette: TerminalPalette }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  return (
    <View style={styles.status} testID="chat-status">
      {status === null ? null : <SymbolView name={STATUS_SYMBOL[status]} tintColor={palette.dim} size={13} style={styles.statusMark} />}
      <Text style={[styles.statusText, { color: palette.dim }]}>{statusLine(status, since, Math.max(now, since))}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  userLane: { alignItems: 'flex-end', paddingHorizontal: 12, paddingVertical: 6 },
  bubble: { maxWidth: '85%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9, gap: 4 },
  text: { fontSize: 16, lineHeight: 22 },
  assistant: { paddingHorizontal: 14, paddingVertical: 6, gap: 4 },
  dim: { fontSize: 12 },
  tool: { marginHorizontal: 12, marginVertical: 3, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 8 },
  toolHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chevron: { width: 12, height: 12 },
  toolName: { fontSize: 14, fontWeight: '600', flexShrink: 0 },
  toolSummary: { fontSize: 13, flex: 1 },
  toolSize: { fontSize: 12, marginLeft: 'auto' },
  toolBody: { marginTop: 8, gap: 8 },
  mono: { fontFamily: 'Menlo', fontSize: 12, lineHeight: 17 },
  marker: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  markerText: { fontSize: 12 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  statusMark: { width: 13, height: 13 },
  statusText: { fontSize: 13 },
});
