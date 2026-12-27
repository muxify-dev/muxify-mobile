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
import { stepRequest, writeRule, type WriteEffect, type WriteEntry, type WriteEvent } from './write-lane';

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
  step: (entry, event) => stepRequest('say', entry, event),
  view: (entry, id): EntryState => (entry.phase === 'queued' ? { kind: 'waiting' } : writeRule.view(entry, id)),
};
