import { rowContent } from './chat-list-encoder';
import type { ChatRow } from './chat-rows';
import type { Entry } from './conversation';

/**
 * Which list draws a Chat View (D2 of ADR 0072): today's inverted `FlatList`, or the native list of
 * `modules/chat-list`. The Settings switch chooses native, and the Chat View gets it while the native
 * list can draw all that the view shows. Until stage 4 it cannot draw the Bottom Slot (the Approval
 * cards, Starting and "Nothing said yet"), and until stages 2 and 3 it draws only the rows below.
 */
export type ChatEngine = 'react-native' | 'native';

export function chatEngine(nativeChosen: boolean, rows: readonly ChatRow[], slot: { cards: boolean; starting: boolean }): ChatEngine {
  if (!nativeChosen || slot.cards || slot.starting || rows.length === 0) return 'react-native';
  return rows.every(nativeDraws) ? 'native' : 'react-native';
}

/**
 * Stage 1: the native list draws the user, assistant, pending, Marker and turn rows, as plain text (D7).
 * A text with Markdown, a link or "Show all" goes to the React Native engine.
 */
export function nativeDraws(row: ChatRow): boolean {
  switch (row.kind) {
    case 'pending':
    case 'marker':
    case 'turn':
      return true;
    case 'user':
    case 'assistant':
      return plainText(row);
    default:
      return false;
  }
}

/** Kept for each Entry, which the store does not change: a new rev of a row is a new Entry. */
const plain = new WeakMap<Entry, boolean>();

function plainText(row: Extract<ChatRow, { kind: 'user' | 'assistant' }>): boolean {
  const known = plain.get(row.entry);
  if (known !== undefined) return known;
  const content = rowContent(row, false);
  const spans = content.kind === 'user' ? content.text
    : content.kind === 'assistant' && content.blocks.every((block) => block.kind === 'paragraph')
      ? content.blocks.flatMap((block) => (block.kind === 'paragraph' ? block.spans : []))
      : null;
  const answer = row.entry.clipped === null && spans !== null && spans.every((span) => span.link === undefined && (span.marks ?? []).length === 0);
  plain.set(row.entry, answer);
  return answer;
}
