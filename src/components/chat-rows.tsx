import { SymbolView, type SFSymbol } from 'expo-symbols';
import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  formatBytes, MARKER_TEXT, statusLine, textBytes, threadLine, toolSummary, toolUsesText, type ChatRow,
} from '@/chat/chat-rows';
import type { AgentStatus, Entry, EntryThread } from '@/chat/conversation';
import type { TerminalPalette } from '@/constants/app-theme';
import type { HostReadError } from '@/domain/host-read';

import { TRYING_AGAIN } from './host-read-row';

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

/** What a row's taps do. The Chat View keeps each one the same for its life, so a row draws again only when its Entries change. */
export interface RowActions {
  onToggle: (key: string) => void;
  /** Opens the whole text of a clipped Entry. */
  onShowAll: (entry: Entry) => void;
  /** Opens a sub-agent's own chat. */
  onOpenThread: (thread: EntryThread) => void;
}

/** A row, closed or open. `open` is the user's tap on a tool row. */
export const ChatRowView = memo(function ChatRowView({ row, open, actions, palette }: RowStyle & {
  row: ChatRow;
  open: boolean;
  actions: RowActions;
}) {
  switch (row.kind) {
    case 'user':
      return <UserBubble entry={row.entry} onShowAll={actions.onShowAll} palette={palette} />;
    case 'assistant':
      return (
        <View style={styles.assistant}>
          <ChatMarkdown text={row.entry.text} palette={palette} />
          <ShowAll entry={row.entry} onShowAll={actions.onShowAll} palette={palette} />
        </View>
      );
    case 'tool':
      return <ToolRow row={row} open={open} actions={actions} palette={palette} />;
    case 'thread':
      return <ThreadRow call={row.call} result={row.result} onOpenThread={actions.onOpenThread} palette={palette} />;
    case 'marker':
      return <MarkerLine text={MARKER_TEXT[row.marker]} palette={palette} />;
    case 'pending':
      return <PendingBubble text={row.text} line={row.line} palette={palette} />;
  }
}, (was, now) => was.open === now.open && was.palette === now.palette && was.actions === now.actions && sameRow(was.row, now.row));

/** A row that draws the same as before: the same Entries, since an Entry never changes under its index. */
function sameRow(a: ChatRow, b: ChatRow): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if ((a.kind === 'tool' || a.kind === 'thread') && (b.kind === 'tool' || b.kind === 'thread')) {
    return a.call === b.call && a.result === b.result;
  }
  if ('entry' in a && 'entry' in b) return a.entry === b.entry;
  if (a.kind === 'pending' && b.kind === 'pending') return a.text === b.text && a.line === b.line;
  return true;
}

function UserBubble({ entry, onShowAll, palette }: { entry: Entry; onShowAll: RowActions['onShowAll']; palette: TerminalPalette }) {
  return (
    <View style={styles.userLane}>
      <View style={[styles.bubble, { backgroundColor: palette.grey + '40' }]}>
        <Text selectable style={[styles.text, { color: palette.foreground }]}>{entry.text}</Text>
        <ShowAll entry={entry} onShowAll={onShowAll} palette={palette} />
      </View>
    </View>
  );
}

/** The user bubble, dimmed, of a message the Agent's Transcript does not have yet, with what became of it under it. */
function PendingBubble({ text, line, palette }: { text: string; line: string; palette: TerminalPalette }) {
  return (
    <View style={styles.userLane} testID="chat-pending">
      <View style={[styles.bubble, styles.pending, { backgroundColor: palette.grey + '40' }]}>
        <Text selectable style={[styles.text, { color: palette.foreground }]}>{text}</Text>
      </View>
      <Text style={[styles.pendingLine, { color: palette.dim }]} testID="chat-pending-line">{line}</Text>
    </View>
  );
}

/** The end of a text the Host cut: its full size, and a tap opens the whole text. */
function ShowAll({ entry, onShowAll, palette }: { entry: Entry; onShowAll: RowActions['onShowAll']; palette: TerminalPalette }) {
  if (entry.clipped === null) return null;
  const words = `Show all · ${formatBytes(entry.clipped)}`;
  return (
    <Pressable onPress={() => onShowAll(entry)} accessibilityRole="button" accessibilityLabel={words} hitSlop={8} style={styles.showAll} testID="chat-show-all">
      <Text style={[styles.showAllText, { color: palette.foreground }]}>{words}</Text>
    </Pressable>
  );
}

function ToolRow({ row, open, actions, palette }: RowStyle & {
  row: Extract<ChatRow, { kind: 'tool' }>;
  open: boolean;
  actions: RowActions;
}) {
  const name = row.call?.tool ?? 'Tool';
  const summary = row.call === null ? '' : toolSummary(row.call.text);
  const size = row.result === null ? null : formatBytes(textBytes(row.result));
  return (
    <View style={[styles.tool, { borderColor: palette.grey + '55' }]}>
      <Pressable
        onPress={() => actions.onToggle(row.key)}
        accessibilityRole="button"
        accessibilityLabel={`${name} ${summary}${size === null ? ', running' : `, ${size}`}`}
        accessibilityState={{ expanded: open }}
        style={styles.toolHead}>
        <SymbolView name={open ? 'chevron.down' : 'chevron.right'} tintColor={palette.dim} size={11} style={styles.chevron} />
        <Text numberOfLines={1} style={[styles.toolName, { color: palette.foreground }]}>{name}</Text>
        {summary === '' ? null : <Text numberOfLines={1} style={[styles.toolSummary, { color: palette.dim }]}>{summary}</Text>}
        <Text style={[styles.toolSize, { color: palette.dim }]}>{size ?? 'running'}</Text>
      </Pressable>
      {open ? (
        <View style={styles.toolBody}>
          {row.call === null ? null : (
            <>
              <Text selectable style={[styles.mono, { color: palette.dim }]}>{row.call.text}</Text>
              <ShowAll entry={row.call} onShowAll={actions.onShowAll} palette={palette} />
            </>
          )}
          {row.result === null ? null : (
            <>
              <Text selectable style={[styles.mono, { color: palette.foreground }]}>{row.result.text}</Text>
              <ShowAll entry={row.result} onShowAll={actions.onShowAll} palette={palette} />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** A sub-agent's row, as "Agent · Explore · 38 tool calls ›": a tap opens its own chat. */
function ThreadRow({ call, result, onOpenThread, palette }: RowStyle & {
  call: Entry;
  result: Entry | null;
  onOpenThread: RowActions['onOpenThread'];
}) {
  const { name, title, toolUses } = threadLine(call, result);
  const trail = toolUses !== null ? toolUsesText(toolUses) : result === null ? 'working' : '';
  const thread = call.thread;
  return (
    <Pressable
      style={[styles.tool, styles.toolHead, { borderColor: palette.grey + '55' }]}
      onPress={thread === null ? undefined : () => onOpenThread(thread)}
      accessibilityRole="button"
      accessibilityLabel={[name, title, trail].filter((part) => part !== '').join(', ')}
      testID="chat-thread-row">
      <SymbolView name="person.2" tintColor={palette.dim} size={11} style={styles.threadMark} />
      <Text numberOfLines={1} style={[styles.toolName, styles.threadName, { color: palette.foreground }]}>{name}</Text>
      {title === '' ? null : <Text numberOfLines={1} style={[styles.toolSummary, { color: palette.dim }]}>{title}</Text>}
      {trail === '' ? null : <Text style={[styles.toolSize, { color: palette.dim }]}>{trail}</Text>}
      <SymbolView name="chevron.right" tintColor={palette.dim} size={11} style={styles.chevron} />
    </Pressable>
  );
}

/**
 * A Host Read of the Chat View, in its rows' look: a spinner and what runs,
 * the reason with Try again, or both while Try again runs (ADR 0040).
 */
export function ChatReadLine({ read, doing, palette, testID }: {
  read: { isPending: boolean; error: Pick<HostReadError<unknown>, 'reason'> | null; retry(): void };
  doing: string;
  palette: TerminalPalette;
  testID: string;
}) {
  const reason = read.error?.reason ?? null;
  if (!read.isPending && reason === null) return null;
  return (
    <View style={styles.read} testID={testID}>
      {read.isPending ? (
        <View style={styles.readLine} accessible accessibilityLabel={reason === null ? doing : 'Trying again'}>
          <ActivityIndicator size="small" color={palette.dim} />
          <Text style={[styles.readText, { color: palette.dim }]}>{reason === null ? `${doing}…` : TRYING_AGAIN}</Text>
        </View>
      ) : null}
      {reason === null ? null : (
        <>
          <Text style={[styles.readText, { color: palette.foreground }]}>{reason}</Text>
          <Pressable
            onPress={read.retry}
            disabled={read.isPending}
            accessibilityRole="button"
            accessibilityLabel={read.isPending ? 'Try again, in progress' : 'Try again'}
            hitSlop={8}>
            <Text style={[styles.retry, { color: palette.foreground, opacity: read.isPending ? 0.4 : 1 }]}>Try again</Text>
          </Pressable>
        </>
      )}
    </View>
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
  pending: { opacity: 0.55 },
  pendingLine: { fontSize: 12, marginTop: 3, marginRight: 4 },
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
  threadMark: { width: 14, height: 12 },
  threadName: { flexShrink: 1 },
  showAll: { alignSelf: 'flex-start', paddingVertical: 2 },
  showAllText: { fontSize: 13, fontWeight: '600' },
  read: { alignItems: 'center', gap: 6, padding: 12 },
  readLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  readText: { fontSize: 13, textAlign: 'center' },
  retry: { fontSize: 14, fontWeight: '600' },
  mono: { fontFamily: 'Menlo', fontSize: 12, lineHeight: 17 },
  marker: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
  markerText: { fontSize: 12 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  statusMark: { width: 13, height: 13 },
  statusText: { fontSize: 13 },
});
