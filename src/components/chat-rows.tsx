import { SymbolView, type SFSymbol } from 'expo-symbols';
import { memo, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  formatBytes, MARKER_TEXT, noticeUsage, OUTPUT_LINES, selectableEntry, statusLine, textBytes, threadActivityLine, threadLine, threadTrail, toolGroupLine, toolSummary, turnLine,
  type ChatRow, type ThreadRow, type ToolRow,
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
  /** A long press on a row: offers Copy and Select Text for the row's Entry. */
  onSelect: (entry: Entry) => void;
}

/** How long a press holds before it is a long press: shorter than the system's, longer than a tap that rests. */
const HOLD_MS = 400;

/** A row, closed or open. `open` is the user's tap on a tool row. A long press on a row with text offers Copy and Select Text. */
export const ChatRowView = memo(function ChatRowView({ row, open, actions, palette }: RowStyle & {
  row: ChatRow;
  open: boolean;
  actions: RowActions;
}) {
  const entry = selectableEntry(row);
  const hold = entry === null ? undefined : () => actions.onSelect(entry);
  const content = rowContent(row, open, actions, palette, hold);
  // Not accessible itself: the row's own buttons keep their labels.
  return hold === undefined ? content : <Pressable accessible={false} onLongPress={hold} delayLongPress={HOLD_MS}>{content}</Pressable>;
}, (was, now) => was.open === now.open && was.palette === now.palette && was.actions === now.actions && sameRow(was.row, now.row));

/** The row's own view. `hold` is its long press, for the buttons that take the touch before the row does. */
function rowContent(row: ChatRow, open: boolean, actions: RowActions, palette: TerminalPalette, hold: (() => void) | undefined) {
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
      return <ToolRowView row={row} open={open} actions={actions} hold={hold} palette={palette} />;
    case 'thread':
      return <ThreadRowView row={row} onOpenThread={actions.onOpenThread} hold={hold} palette={palette} />;
    case 'toolGroup':
      return <ToolGroupRow row={row} open={open} onToggle={actions.onToggle} palette={palette} />;
    case 'command':
      return <CommandBubble entry={row.entry} onShowAll={actions.onShowAll} palette={palette} />;
    case 'commandOutput':
      return <CommandOutput row={row} open={open} actions={actions} hold={hold} palette={palette} />;
    case 'notice':
      return <NoticeRow row={row} open={open} actions={actions} hold={hold} palette={palette} />;
    case 'marker':
      return <MarkerLine text={MARKER_TEXT[row.marker]} palette={palette} />;
    case 'turn':
      return <MarkerLine text={turnLine(row.span)} palette={palette} />;
    case 'pending':
      return <PendingBubble text={row.text} line={row.line} palette={palette} />;
  }
}

/** A row that draws the same as before: the same Entries, since an Entry never changes under its index. */
function sameRow(a: ChatRow, b: ChatRow): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === 'toolGroup' && b.kind === 'toolGroup') {
    return a.members.length === b.members.length && a.members.every((member, i) => sameRow(member, b.members[i]));
  }
  if (a.kind === 'tool' && b.kind === 'tool') return a.call === b.call && a.result === b.result && a.nested === b.nested;
  if (a.kind === 'thread' && b.kind === 'thread') return a.call === b.call && a.result === b.result && a.notice === b.notice && a.activity === b.activity;
  if ('entry' in a && 'entry' in b) return a.entry === b.entry;
  if (a.kind === 'turn' && b.kind === 'turn') return a.span === b.span;
  if (a.kind === 'pending' && b.kind === 'pending') return a.text === b.text && a.line === b.line;
  return true;
}

function UserBubble({ entry, onShowAll, palette }: { entry: Entry; onShowAll: RowActions['onShowAll']; palette: TerminalPalette }) {
  return (
    <View style={styles.userLane}>
      <View style={[styles.bubble, { backgroundColor: palette.grey + '40' }]}>
        <Text style={[styles.text, { color: palette.foreground }]}>{entry.text}</Text>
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
        <Text style={[styles.text, { color: palette.foreground }]}>{text}</Text>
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

function ToolRowView({ row, open, actions, hold, palette }: RowStyle & {
  row: ToolRow;
  open: boolean;
  actions: RowActions;
  hold: (() => void) | undefined;
}) {
  const name = row.call?.tool ?? 'Tool';
  const summary = row.call === null ? '' : toolSummary(row.call.text);
  const size = row.result === null ? null : formatBytes(textBytes(row.result));
  return (
    <View style={[styles.tool, row.nested ? styles.nested : null, { borderColor: palette.grey + '55' }]}>
      <Pressable
        onPress={() => actions.onToggle(row.key)}
        onLongPress={hold}
        delayLongPress={HOLD_MS}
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
              <Text style={[styles.mono, { color: palette.dim }]}>{row.call.text}</Text>
              <ShowAll entry={row.call} onShowAll={actions.onShowAll} palette={palette} />
            </>
          )}
          {row.result === null ? null : (
            <>
              <Text style={[styles.mono, { color: palette.foreground }]}>{row.result.text}</Text>
              <ShowAll entry={row.result} onShowAll={actions.onShowAll} palette={palette} />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** A run of tool rows as one line: "Used 5 tools, now using Bash" and what they were. A tap shows or hides the rows. */
function ToolGroupRow({ row, open, onToggle, palette }: RowStyle & { row: Extract<ChatRow, { kind: 'toolGroup' }>; open: boolean; onToggle: RowActions['onToggle'] }) {
  const { title, detail } = toolGroupLine(row.members);
  return (
    <View style={[styles.tool, { borderColor: palette.grey + '55' }]}>
      <Pressable
        onPress={() => onToggle(row.key)}
        accessibilityRole="button"
        accessibilityLabel={detail === '' ? title : `${title}, ${detail}`}
        accessibilityState={{ expanded: open }}
        style={styles.toolHead}
        testID="chat-tool-group">
        <SymbolView name={open ? 'chevron.down' : 'chevron.right'} tintColor={palette.dim} size={11} style={styles.chevron} />
        <Text numberOfLines={1} style={[styles.toolName, styles.groupTitle, { color: palette.foreground }]}>{title}</Text>
        {detail === '' ? <View style={styles.fill} /> : <Text numberOfLines={1} style={[styles.toolSummary, { color: palette.dim }]}>{detail}</Text>}
      </Pressable>
    </View>
  );
}

/** A slash command or `!` shell command the user ran: a user bubble in monospace. */
function CommandBubble({ entry, onShowAll, palette }: { entry: Entry; onShowAll: RowActions['onShowAll']; palette: TerminalPalette }) {
  return (
    <View style={styles.userLane} testID="chat-command">
      <View style={[styles.bubble, { backgroundColor: palette.grey + '40' }]}>
        <Text style={[styles.text, styles.commandText, { color: palette.foreground }]}>{entry.text}</Text>
        <ShowAll entry={entry} onShowAll={onShowAll} palette={palette} />
      </View>
    </View>
  );
}

/** What a command printed, dim, under the command's side. Closed after a few lines; a tap opens all of it. */
function CommandOutput({ row, open, actions, hold, palette }: RowStyle & { row: Extract<ChatRow, { kind: 'commandOutput' }>; open: boolean; actions: RowActions; hold: (() => void) | undefined }) {
  const long = row.entry.text.split('\n').length > OUTPUT_LINES;
  const text = (
    <Text numberOfLines={open ? undefined : OUTPUT_LINES} style={[styles.mono, styles.outputText, { color: palette.dim }]}>
      {row.entry.text}
    </Text>
  );
  return (
    <View style={styles.outputLane} testID="chat-command-output">
      {long ? (
        <Pressable onPress={() => actions.onToggle(row.key)} onLongPress={hold} delayLongPress={HOLD_MS} accessibilityRole="button" accessibilityLabel="Command output" accessibilityState={{ expanded: open }}>
          {text}
        </Pressable>
      ) : text}
      <ShowAll entry={row.entry} onShowAll={actions.onShowAll} palette={palette} />
    </View>
  );
}

const NOTICE_SYMBOL = { completed: 'checkmark.circle', failed: 'xmark.circle' } as const satisfies Record<string, SFSymbol>;

/** A finished background task as one line: status mark, summary, "33 tools · 9 min". A tap opens its result. */
function NoticeRow({ row, open, actions, hold, palette }: RowStyle & { row: Extract<ChatRow, { kind: 'notice' }>; open: boolean; actions: RowActions; hold: (() => void) | undefined }) {
  const { notice, entry } = row;
  const usage = noticeUsage(notice);
  const symbol: SFSymbol = notice.status === 'completed' || notice.status === 'failed' ? NOTICE_SYMBOL[notice.status] : 'circle.fill';
  const canOpen = entry.text !== '';
  const line = (
    <>
      <SymbolView name={symbol} tintColor={palette.dim} size={symbol === 'circle.fill' ? 6 : 12} style={styles.noticeMark} />
      <Text numberOfLines={1} style={[styles.toolSummary, { color: palette.dim }]}>{notice.summary}</Text>
      {usage === '' ? null : <Text style={[styles.toolSize, { color: palette.dim }]}>{usage}</Text>}
      {canOpen ? <SymbolView name={open ? 'chevron.down' : 'chevron.right'} tintColor={palette.dim} size={11} style={styles.chevron} /> : null}
    </>
  );
  return (
    <View style={[styles.tool, { borderColor: palette.grey + '55' }]} testID="chat-notice">
      {canOpen ? (
        <Pressable
          onPress={() => actions.onToggle(row.key)}
          onLongPress={hold}
          delayLongPress={HOLD_MS}
          accessibilityRole="button"
          accessibilityLabel={usage === '' ? notice.summary : `${notice.summary}, ${usage}`}
          accessibilityState={{ expanded: open }}
          style={styles.toolHead}>
          {line}
        </Pressable>
      ) : (
        <View style={styles.toolHead} accessible accessibilityLabel={notice.summary}>{line}</View>
      )}
      {open ? (
        <View style={styles.toolBody}>
          <Text style={[styles.mono, { color: palette.foreground }]}>{entry.text}</Text>
          <ShowAll entry={entry} onShowAll={actions.onShowAll} palette={palette} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * A sub-agent's row, as "Agent · Explore · 38 tool calls ›": a tap opens its own chat. While the
 * sub-agent works and the Host reports it, a second line says what it does, in a Tool group's words.
 */
function ThreadRowView({ row, onOpenThread, hold, palette }: RowStyle & {
  row: ThreadRow;
  hold: (() => void) | undefined;
  onOpenThread: RowActions['onOpenThread'];
}) {
  const { name, title } = threadLine(row);
  const trail = threadTrail(row);
  const live = threadActivityLine(row);
  const liveText = live === null ? '' : live.detail === '' ? live.title : `${live.title} · ${live.detail}`;
  const { thread } = row;
  return (
    <Pressable
      style={[styles.tool, { borderColor: palette.grey + '55' }]}
      onPress={() => onOpenThread(thread)}
      onLongPress={hold}
      delayLongPress={HOLD_MS}
      accessibilityRole="button"
      accessibilityLabel={[name, title, trail, liveText].filter((part) => part !== '').join(', ')}
      testID="chat-thread-row">
      <View style={styles.toolHead}>
        <SymbolView name="person.2" tintColor={palette.dim} size={11} style={styles.threadMark} />
        <Text numberOfLines={1} style={[styles.toolName, styles.threadName, { color: palette.foreground }]}>{name}</Text>
        {title === '' ? null : <Text numberOfLines={1} style={[styles.toolSummary, { color: palette.dim }]}>{title}</Text>}
        {trail === '' ? null : <Text style={[styles.toolSize, { color: palette.dim }]}>{trail}</Text>}
        <SymbolView name="chevron.right" tintColor={palette.dim} size={11} style={styles.chevron} />
      </View>
      {liveText === '' ? null : <Text numberOfLines={1} style={[styles.threadLive, { color: palette.dim }]} testID="chat-thread-live">{liveText}</Text>}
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

/**
 * The last row: the Status with its mark, the time since it changed (it ticks while it shows) and the
 * sub-agents that work. With any, it is a button that opens their list; with none, it is plain text.
 */
export function StatusRow({ agent, status, since, clockOffset, subAgents, onSubAgents, palette }: {
  agent: string | null;
  status: AgentStatus | null;
  since: number;
  clockOffset: number;
  subAgents: number;
  onSubAgents: () => void;
  palette: TerminalPalette;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  const line = statusLine({ agent, status, since, now: now + clockOffset, subAgents });
  const content = (
    <>
      {status === null ? null : <SymbolView name={STATUS_SYMBOL[status]} tintColor={palette.dim} size={13} style={styles.statusMark} />}
      <Text style={[styles.statusText, { color: palette.dim }]}>{line}</Text>
      {subAgents === 0 ? null : <SymbolView name="chevron.up" tintColor={palette.dim} size={10} style={styles.chevron} />}
    </>
  );
  return subAgents === 0 ? (
    <View style={styles.status} testID="chat-status">{content}</View>
  ) : (
    <Pressable
      onPress={onSubAgents}
      accessibilityRole="button"
      accessibilityLabel={line}
      accessibilityHint="Lists the sub-agents"
      style={styles.status}
      testID="chat-status">
      {content}
    </Pressable>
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
  nested: { marginLeft: 28 },
  groupTitle: { flexShrink: 1 },
  fill: { flex: 1 },
  commandText: { fontFamily: 'Menlo', fontSize: 14, lineHeight: 20 },
  outputLane: { alignItems: 'flex-end', paddingHorizontal: 16, paddingVertical: 2 },
  outputText: { maxWidth: '85%', textAlign: 'right' },
  noticeMark: { width: 14, height: 12 },
  toolBody: { marginTop: 8, gap: 8 },
  threadMark: { width: 14, height: 12 },
  threadName: { flexShrink: 1 },
  threadLive: { fontSize: 12, marginTop: 4, marginLeft: 20 },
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
  statusText: { fontSize: 13, flexShrink: 1 },
});
