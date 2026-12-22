/**
 * The rules of the say Lane: one Say to the Agent of a conversation, in order.
 *
 * A Say has a Request id, and a Host Server that has `say-request` answers a
 * second send of the id with the answer of the first (desktop ADR 0145). So
 * after a break the Lane does what the write Lane does: it sends the same Say
 * again, once, with the same id, and with no answer to that either the Say is
 * in doubt. What a Say adds is order. The messages to one conversation reach
 * the Agent in the order the user sent them, so a Say waits in the Lane until
 * the Say before it has ended. Lanes of other conversations do not wait for it.
 *
 * Pure: the Outbox sends, and feeds the answers back in.
 */
import type { EntryState, LaneRule } from './entry';
import { FIRST_SEND, writeRule, type WriteEffect, type WriteEntry, type WriteEvent } from './write-lane';

/** `queued`: an older Say of the conversation has not ended. Then the phases of a write. */
export type SayEntry = { readonly phase: 'queued' } | WriteEntry;

export type SayEvent =
  | WriteEvent
  /** The Say before this one ended, as answered, refused or in doubt. It is this Say's turn. */
  | { readonly kind: 'turn' };

export type SayEffect = WriteEffect;

export const QUEUED: SayEntry = { phase: 'queued' };

export const sayRule: LaneRule<SayEntry, SayEvent, SayEffect> = {
  afterBreak: 'send-again',
  step: (entry, event) => {
    // The Host door reports the end of a channel as its own answer, so a link event adds nothing.
    if (event.kind === 'connected' || event.kind === 'lost') return { state: entry, effects: [] };
    if (entry.phase === 'queued') {
      return event.kind === 'turn'
        ? { state: FIRST_SEND, effects: [{ kind: 'send', again: false }] }
        : { state: entry, effects: [] };
    }
    if (event.kind === 'turn') return { state: entry, effects: [] };
    const next = writeRule.step(entry, event, NO_CONTEXT);
    return { state: next.state, effects: next.effects as readonly SayEffect[] };
  },
  view: (entry, id): EntryState => (entry.phase === 'queued' ? { kind: 'waiting' } : writeRule.view(entry, id)),
};

const NO_CONTEXT = { now: 0, ttlMs: 0, maxBatchBytes: 0, nextSeq: 0 } as const;
