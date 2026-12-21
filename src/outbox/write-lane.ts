/**
 * The rules of the write Lane: one Host Write, sent again one time.
 *
 * A Host Write has a Request id, and the Host applies a Request one time and
 * answers a second send with the end of the first (ADR 0021). So after a break,
 * which here is a channel that ended before the `end`, the Lane sends the same
 * request again, once. With no answer to that either, the write is in doubt.
 * Pure: the Outbox sends and feeds the answers back in.
 */
import type { EntryState, LaneRule } from './entry';

export type WriteEntry =
  /** The request is out. `tries`: 1 for the first send, 2 for the one after a break. */
  | { readonly phase: 'sending'; readonly tries: 1 | 2 }
  | { readonly phase: 'ended'; readonly end: WriteEnd };

/** How a write ended: the Host's answer, an end thrown as it is, or a request in doubt. */
export type WriteEnd =
  | { readonly kind: 'answered'; readonly value: unknown }
  | { readonly kind: 'thrown'; readonly error: unknown }
  | { readonly kind: 'in-doubt'; readonly cause: unknown };

export type WriteEvent =
  | { readonly kind: 'answered'; readonly value: unknown }
  /** The channel ended before the `end`: the Host Server went, or the Connection did. */
  | { readonly kind: 'channel-ended' }
  /** Any other end of the send: a refusal, or a Connection that did not open. */
  | { readonly kind: 'failed'; readonly error: unknown };

export type WriteEffect =
  | { readonly kind: 'send'; readonly again: boolean }
  | { readonly kind: 'settled'; readonly end: WriteEnd };

export const FIRST_SEND: WriteEntry = { phase: 'sending', tries: 1 };

const NO_ANSWER = 'The Host Server ended before it answered.';

export function stepWrite(entry: WriteEntry, event: WriteEvent): { entry: WriteEntry; effects: WriteEffect[] } {
  if (entry.phase === 'ended') return { entry, effects: [] };
  const end = (settled: WriteEnd) => ({ entry: { phase: 'ended', end: settled } as const, effects: [{ kind: 'settled', end: settled } as const] });
  switch (event.kind) {
    case 'answered':
      return end({ kind: 'answered', value: event.value });
    case 'channel-ended':
      return entry.tries === 1
        ? { entry: { phase: 'sending', tries: 2 }, effects: [{ kind: 'send', again: true }] }
        : end({ kind: 'in-doubt', cause: new Error(NO_ANSWER) });
    case 'failed':
      // A failure before the first request went out reached nothing. After the second, the first may have.
      return entry.tries === 1 ? end({ kind: 'thrown', error: event.error }) : end({ kind: 'in-doubt', cause: event.error });
  }
}

export const writeRule: LaneRule<WriteEntry, WriteEvent, WriteEffect> = {
  afterBreak: 'send-again',
  step: (entry, event) => {
    // The Host door reports the end of a write's channel as its own answer, so a link event adds nothing.
    if (event.kind === 'connected' || event.kind === 'lost') return { state: entry, effects: [] };
    const next = stepWrite(entry, event);
    return { state: next.entry, effects: next.effects };
  },
  view: (entry): EntryState => {
    if (entry.phase === 'sending') return { kind: 'sent', at: 0, tries: entry.tries };
    const { end } = entry;
    if (end.kind === 'answered') return { kind: 'confirmed', answer: end.value };
    if (end.kind === 'in-doubt') return { kind: 'in-doubt', reason: NO_ANSWER };
    return { kind: 'refused', reason: end.error instanceof Error ? end.error.message : String(end.error) };
  },
};
