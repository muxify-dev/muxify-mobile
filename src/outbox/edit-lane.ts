/**
 * The edit Lane: the edits of one Window's Browser Tabs, in order.
 *
 * An edit names its Tabs by id, and the Host takes a second send of it as the
 * same edit (desktop ADR 0148). So an edit is never in doubt: with no answer,
 * for any reason that is not the Host's refusal, it waits and goes again with
 * the same Request id, until the Host answers it.
 *
 * The rule is desktop Muxify's `EditLane`, in the Swift that both apps share.
 * This file keeps the answers and says when an edit goes again. The Outbox
 * tells an edit `connected` when it is its turn and a link can take it.
 */
import { stepLane } from '@/tmux/native-control';

import type { EntryState, LaneRule } from './entry';

export type EditEntry =
  /** An older edit of the Window has not ended, or the last send got no answer. */
  | { readonly phase: 'waiting'; readonly tries: number }
  | { readonly phase: 'sending'; readonly tries: number }
  | { readonly phase: 'ended'; readonly end: EditEnd };

export type EditEnd = { readonly kind: 'answered'; readonly value: unknown } | { readonly kind: 'refused'; readonly error: Error };

export type EditEvent =
  | { readonly kind: 'answered'; readonly value: unknown }
  | { readonly kind: 'refused'; readonly error: Error }
  /** The send ended with no answer of the Host: the Connection or the Host Server went, or the Deadline passed. */
  | { readonly kind: 'channel-ended' };

export type EditEffect =
  | { readonly kind: 'send' }
  /** Give the edit its turn again later. `tries` is how many sends it has had. */
  | { readonly kind: 'wait'; readonly tries: number };

export const UNSENT: EditEntry = { phase: 'waiting', tries: 0 };

export const editRule: LaneRule<EditEntry, EditEvent, EditEffect> = {
  afterBreak: 'send-again',
  step(entry, event) {
    const phase = entry.phase === 'ended' ? entry.end.kind : entry.phase;
    const decision: { kind: 'same' | 'waiting' | 'send' | EditEnd['kind'] } = JSON.parse(stepLane(JSON.stringify({ lane: 'edit', phase, event: event.kind })));
    if (decision.kind === 'same' || entry.phase === 'ended') return { state: entry, effects: [] };
    if (decision.kind === 'send') return { state: { phase: 'sending', tries: entry.tries + 1 }, effects: [{ kind: 'send' }] };
    if (decision.kind === 'waiting') return { state: { phase: 'waiting', tries: entry.tries }, effects: [{ kind: 'wait', tries: entry.tries }] };
    if (event.kind !== decision.kind) throw new Error('The edit decision does not match the event');
    return { state: { phase: 'ended', end: event as EditEnd }, effects: [{ kind: 'settled' }] };
  },
  view(entry): EntryState {
    if (entry.phase === 'waiting') return { kind: 'waiting' };
    if (entry.phase === 'sending') return { kind: 'sent', at: 0, tries: entry.tries };
    return entry.end.kind === 'answered'
      ? { kind: 'confirmed', answer: entry.end.value }
      : { kind: 'refused', reason: entry.end.error.message };
  },
};

/** The last send after which a clock gives an edit its next turn. After it, only a link that comes back does. */
const TIMED_TRIES = 10;

/** How long an edit with no answer waits for its next turn: 1 s, doubled up to 30 s; null is until a link comes back. */
export function editPause(tries: number): number | null {
  return tries > TIMED_TRIES ? null : Math.min(1000 * 2 ** (tries - 1), 30_000);
}
