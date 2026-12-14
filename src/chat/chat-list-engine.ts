import { webLinkRuns } from '@/browser/link-rule';

import type { ChatRow } from './chat-rows';
import type { Entry } from './conversation';
import { markdownBlocks } from './markdown-blocks';

/**
 * Which list draws a Chat View (D2 of ADR 0072): today's inverted `FlatList`, or the native list of
 * `modules/chat-list`. The Settings switch chooses native, and the Chat View gets it while the native
 * list can draw all that the view shows. Until stage 4 it cannot draw the Bottom Slot (the Approval
 * cards, Starting and "Nothing said yet"), and until stage 3 it draws no Markdown and no link.
 */
export type ChatEngine = 'react-native' | 'native';

export function chatEngine(nativeChosen: boolean, rows: readonly ChatRow[], slot: { cards: boolean; starting: boolean }): ChatEngine {
  if (!nativeChosen || slot.cards || slot.starting || rows.length === 0) return 'react-native';
  return rows.every(nativeDraws) ? 'native' : 'react-native';
}

/**
 * Stage 2: the native list draws every kind of row, but its texts only as plain text (D7). A row with a link, or an
 * answer with Markdown, goes to the React Native engine. The check reads the whole texts of the row's Entries, not
 * the part that shows, so opening or folding a row never changes the engine.
 */
export function nativeDraws(row: ChatRow): boolean {
  switch (row.kind) {
    case 'pending':
    case 'marker':
    case 'turn':
    case 'thread':
      return true;
    // An open group shows its tool rows after it: the group takes their answer, so a tap that opens it keeps the engine.
    case 'toolGroup':
      return row.members.every(nativeDraws);
    case 'user':
    case 'command':
    case 'commandOutput':
    case 'notice':
      return !linked(row.entry);
    case 'tool':
      return !(row.call !== null && linked(row.call)) && !(row.result !== null && linked(row.result));
    case 'assistant':
      return plainAnswer(row.entry);
  }
}

// Kept for each Entry, which the store does not change: a new rev of a row is a new Entry.
const hasLink = new WeakMap<Entry, boolean>();
const plain = new WeakMap<Entry, boolean>();

function linked(entry: Entry): boolean {
  let answer = hasLink.get(entry);
  if (answer === undefined) {
    answer = webLinkRuns(entry.text).some((run) => run.url !== null);
    hasLink.set(entry, answer);
  }
  return answer;
}

function plainAnswer(entry: Entry): boolean {
  let answer = plain.get(entry);
  if (answer === undefined) {
    answer = markdownBlocks(entry.text).every((block) => block.kind === 'paragraph'
      && block.spans.every((span) => span.link === undefined && (span.marks ?? []).length === 0));
    plain.set(entry, answer);
  }
  return answer;
}
