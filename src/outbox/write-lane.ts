/**
 * The rules of the write Lane: one Host Write, sent again one time.
 *
 * A Host Write has a Request id, and the Host applies a Request one time and
 * answers a second send with the end of the first (ADR 0021). So after a break,
 * which here is a channel that ended before the `end`, the Lane sends the same
 * request again, once. With no answer to that either, the write is in doubt.
 * Pure: the Outbox sends and feeds the answers back in.
 */
import { stepLane } from '@/tmux/native-control';

import type { SayEntry, SayEvent } from './say-lane';
import type { EntryState, LaneRule, LinkEvent } from './entry';

export type WriteEntry =
  /** The request is out. `tries`: 1 for the first send, 2 for the one after a break. */
  | { readonly phase: 'sending'; readonly tries: 1 | 2 }
  | { readonly phase: 'ended'; readonly end: WriteEnd };

/** How a write ended: the Host's answer, an end thrown as it is, or a request in doubt. */
export type WriteEnd =
  | { readonly kind: 'answered'; readonly value: unknown }
  | { readonly kind: 'thrown'; readonly error: unknown }
  | { readonly kind: 'in-doubt'; readonly cause: unknown };

/** The cause of a write that passed its Deadline. */
export const NO_ANSWER_IN_TIME = 'The Host did not answer in time.';

export type WriteEvent =
  | { readonly kind: 'answered'; readonly value: unknown }
  /** The channel ended before the `end`: the Host Server went, or the Connection did. */
  | { readonly kind: 'channel-ended' }
  /** The send passed its Deadline (R2): it is in doubt, whichever send it was. */
  | { readonly kind: 'deadline' }
  /** Any other end of the send: a refusal, or a Connection that did not open. */
  | { readonly kind: 'failed'; readonly error: unknown };

export type WriteEffect =
  | { readonly kind: 'send'; readonly again: boolean }
  | { readonly kind: 'settled'; readonly end: WriteEnd };

export const FIRST_SEND: WriteEntry = { phase: 'sending', tries: 1 };

const NO_ANSWER = 'The Host Server ended before it answered.';

type Decision =
  | { kind: 'same' | 'answered' | 'thrown' }
  | { kind: 'send'; tries: 1 | 2 }
  | { kind: 'in-doubt'; why: 'failure' | 'channelEnded' | 'deadline' };

// Host answers and errors can be class instances. Send their kinds and apply the decision to the original objects.
export function stepRequest(lane: 'write' | 'say', entry: SayEntry, event: SayEvent | LinkEvent): {
  state: SayEntry; effects: WriteEffect[];
} {
  const phase = entry.phase === 'queued' ? 'queued' : entry.phase === 'ended' ? entry.end.kind :
    entry.tries === 1 ? 'first' : 'second';
  const decision: Decision = JSON.parse(stepLane(JSON.stringify({ lane, phase, event: event.kind })));
  const settle = (end: WriteEnd) => ({
    state: { phase: 'ended', end } as const, effects: [{ kind: 'settled', end } as const],
  });
  switch (decision.kind) {
    case 'same': return { state: entry, effects: [] };
    case 'send':
      return { state: { phase: 'sending', tries: decision.tries }, effects: [{ kind: 'send', again: decision.tries === 2 }] };
    case 'answered':
      if (event.kind === 'answered') return settle({ kind: 'answered', value: event.value });
      break;
    case 'thrown':
      if (event.kind === 'failed') return settle({ kind: 'thrown', error: event.error });
      break;
    case 'in-doubt':
      if (decision.why === 'failure') {
        if (event.kind === 'failed') return settle({ kind: 'in-doubt', cause: event.error });
        break;
      }
      return settle({ kind: 'in-doubt', cause: new Error(decision.why === 'deadline' ? NO_ANSWER_IN_TIME : NO_ANSWER) });
  }
  throw new Error('The Host Write decision does not match the event');
}

export function stepWrite(entry: WriteEntry, event: WriteEvent | LinkEvent): { entry: WriteEntry; effects: WriteEffect[] } {
  const next = stepRequest('write', entry, event);
  if (next.state.phase === 'queued') throw new Error('Only a Say can wait for a turn');
  return { entry: next.state, effects: next.effects };
}

export const writeRule: LaneRule<WriteEntry, WriteEvent, WriteEffect> = {
  afterBreak: 'send-again',
  step: (entry, event) => {
    // The Host door reports the end of a write's channel as its own answer, so a link event adds nothing.
    const next = stepWrite(entry, event);
    return { state: next.entry, effects: next.effects };
  },
  view: (entry): EntryState => {
    if (entry.phase === 'sending') return { kind: 'sent', at: 0, tries: entry.tries };
    const { end } = entry;
    if (end.kind === 'answered') return { kind: 'confirmed', answer: end.value };
    if (end.kind === 'in-doubt') return { kind: 'in-doubt', reason: end.cause instanceof Error ? end.cause.message : NO_ANSWER };
    return { kind: 'refused', reason: end.error instanceof Error ? end.error.message : String(end.error) };
  },
};
