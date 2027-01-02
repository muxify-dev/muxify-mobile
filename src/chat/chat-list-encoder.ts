import { webLinkRuns } from '@/browser/link-rule';

import { ROW_CONTRACT_VERSION, type Part, type RowBatch, type RowContent, type RowStamp, type ShowAll, type Span, type WireRow } from './chat-list-contract';
import {
  formatBytes, MARKER_TEXT, noticeUsage, OUTPUT_LINES, sameRow, subagentActivityLine, textBytes, threadLine, threadTrail, toolGroupLine, toolSummary,
  turnLine, type ChatRow,
} from './chat-rows';
import type { Entry } from './conversation';
import { linkFields, markdownBlocks } from './markdown-blocks';

/** What a cell draws for a row: every word of it, made in JS (D4 of ADR 0072). */
export function rowContent(row: ChatRow, open: boolean): RowContent {
  switch (row.kind) {
    case 'user':
      return { kind: 'user', text: linkSpans(row.entry.text), ...showAllOf(row.entry) };
    case 'assistant':
      return { kind: 'assistant', blocks: markdownBlocks(row.entry.text), ...showAllOf(row.entry) };
    case 'tool': {
      const content: Extract<RowContent, { kind: 'tool' }> = {
        kind: 'tool',
        name: row.call?.tool ?? 'Tool',
        summary: row.call === null ? '' : toolSummary(row.call.text),
        size: row.result === null ? null : formatBytes(textBytes(row.result)),
        open,
        nested: row.nested === true,
      };
      if (open && row.call !== null) content.call = part(row.call);
      if (open && row.result !== null) content.result = part(row.result);
      return content;
    }
    case 'thread': {
      const { name, title } = threadLine(row);
      const live = subagentActivityLine(row.subagent);
      return {
        kind: 'thread', name, title, trail: threadTrail(row),
        live: live === null ? null : live.detail === '' ? live.title : `${live.title} · ${live.detail}`,
      };
    }
    case 'marker':
      return { kind: 'marker', text: MARKER_TEXT[row.marker] };
    case 'turn':
      return { kind: 'turn', text: turnLine(row.span) };
    case 'command':
      return { kind: 'command', text: linkSpans(row.entry.text), ...showAllOf(row.entry) };
    case 'commandOutput': {
      const lines = row.entry.text.split('\n', OUTPUT_LINES + 1);
      const canToggle = lines.length > OUTPUT_LINES;
      const text = canToggle && !open ? lines.slice(0, OUTPUT_LINES).join('\n') : row.entry.text;
      return { kind: 'commandOutput', text: linkSpans(text), open: canToggle ? open : null, ...showAllOf(row.entry) };
    }
    case 'notice': {
      const { notice, entry } = row;
      const canOpen = entry.text !== '';
      const content: Extract<RowContent, { kind: 'notice' }> = {
        kind: 'notice',
        mark: notice.status === 'completed' || notice.status === 'failed' ? notice.status : 'other',
        summary: notice.summary,
        usage: noticeUsage(notice),
        open: canOpen ? open : null,
      };
      if (canOpen && open) content.body = part(entry);
      return content;
    }
    case 'recap':
      return { kind: 'recap', text: [{ text: '※ Recap  ', marks: ['bold'] }, ...linkSpans(row.entry.text)], ...showAllOf(row.entry) };
    case 'toolGroup':
      return { kind: 'toolGroup', ...toolGroupLine(row.members), open };
    case 'pending':
      return { kind: 'pending', text: row.text, line: row.line };
  }
}

/** Plain Entry text with its bare http and https URLs as links, as `LinkedText` draws it. */
function linkSpans(text: string): Span[] {
  return webLinkRuns(text).map(({ text: run, url }) => (url === null ? { text: run } : { text: run, ...linkFields(url) }));
}

function showAllOf(entry: Entry): { showAll?: ShowAll } {
  return entry.clipped === null ? {} : { showAll: { entry: entry.index, label: `Show all · ${formatBytes(entry.clipped)}` } };
}

function part(entry: Entry): Part {
  return { text: linkSpans(entry.text), ...showAllOf(entry) };
}

interface SentRow {
  row: ChatRow;
  open: boolean;
  rev: number;
}

/** What JS has sent to one native list. Keep it for the life of the view; `forgetRows` after a `resync`. */
export interface SentRows {
  readonly rows: ReadonlyMap<string, SentRow>;
  readonly order: readonly RowStamp[];
  /** The last `rev` given. Revs only go up, also across a `forgetRows`, so a stale stamp never matches. */
  readonly lastRev: number;
}

export const NOTHING_SENT: SentRows = { rows: new Map(), order: [], lastRev: 0 };

/** Native lost its rows: the next batch carries the content of every row. */
export function forgetRows(sent: SentRows): SentRows {
  return { ...NOTHING_SENT, lastRev: sent.lastRev };
}

/**
 * The batch that brings native from `sent` to `rows` (D4): the order of every
 * row, and the content only of the rows that are new or draw differently, by
 * `sameRow` and the open state. Null when nothing changed.
 */
export function encodeRows(rows: readonly ChatRow[], open: ReadonlySet<string>, sent: SentRows): { batch: RowBatch | null; sent: SentRows } {
  let lastRev = sent.lastRev;
  const next = new Map<string, SentRow>();
  const order: RowStamp[] = [];
  const changed: WireRow[] = [];
  for (const row of rows) {
    const isOpen = open.has(row.key);
    const was = sent.rows.get(row.key);
    if (was !== undefined && was.open === isOpen && sameRow(was.row, row)) {
      next.set(row.key, { row, open: isOpen, rev: was.rev });
      order.push({ key: row.key, rev: was.rev });
      continue;
    }
    const rev = ++lastRev;
    next.set(row.key, { row, open: isOpen, rev });
    order.push({ key: row.key, rev });
    changed.push({ key: row.key, rev, ...rowContent(row, isOpen) });
  }
  const sentNow: SentRows = { rows: next, order, lastRev };
  if (changed.length === 0 && sameOrder(order, sent.order)) return { batch: null, sent: sentNow };
  return { batch: { v: ROW_CONTRACT_VERSION, order, rows: changed }, sent: sentNow };
}

/**
 * The JSON that native decodes. Swift refuses the whole batch for one lone
 * surrogate (half an emoji), and the chat then draws no row at all, so each
 * one goes as U+FFFD.
 */
export function batchJSON(batch: RowBatch): string {
  return JSON.stringify(batch, (_, value: unknown) => (typeof value === 'string' ? wellFormed(value) : value));
}

/** The text with each lone surrogate as U+FFFD. Matching the pairs first keeps every whole emoji. */
function wellFormed(text: string): string {
  return text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (match) => (match.length === 2 ? match : '\uFFFD'));
}

function sameOrder(a: readonly RowStamp[], b: readonly RowStamp[]): boolean {
  return a.length === b.length && a.every((stamp, i) => stamp.key === b[i].key && stamp.rev === b[i].rev);
}
