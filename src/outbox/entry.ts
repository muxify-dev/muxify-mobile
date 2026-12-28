/**
 * The one entry model of the Outbox (ADR 0098).
 *
 * A Change alters the Host, and waits in the Outbox as an Entry until the Host
 * confirms it. Entries of one Target go through one Lane, in order, and each
 * Lane kind has one pure `LaneRule`: what it does after a break, how it steps,
 * and how its state reads as an `EntryState`. A read only asks, so it has no
 * kind here and never enters the Outbox.
 */
import type { HostDoor, SayRequest, WriteRequest } from '@/ssh/host-call';

import type { HoldReason, Key } from './key-lane';
import type { Verb } from './verb-lane';

/** The Pane that a key goes into. */
export interface PaneTarget {
  readonly pane: string;
}

/** The Session that a tmux verb changes: its id when the Attach knows it. */
export interface SessionTarget {
  readonly session: string;
}

/**
 * What a Host Write acts on, as one string that two writes share when they act
 * on the same thing: `topic:<id>`, `session:<id>`, `window:<id>`,
 * `board_session:<id>`, or `host` for a write with no target.
 */
export type WriteLaneTarget = string;

/** The part of the Host door that the write Lane sends through. */
export type WriteDoor = Pick<HostDoor, 'write'>;

/** The part of the Host door that the say Lane sends through. */
export type SayDoor = Pick<HostDoor, 'say'>;

/** The conversation that a Say goes to: its id. One say Lane for each. */
export type ConversationTarget = string;

export type KeysChange = { readonly kind: 'keys'; readonly target: PaneTarget; readonly key: Key }; // id: Seq
export type VerbChange = { readonly kind: 'verb'; readonly target: SessionTarget; readonly verb: Verb }; // id: Op
export type WriteChange = {
  readonly kind: 'write';
  readonly target: WriteLaneTarget;
  /** The request as the Host Server takes it, with its Request id inside. */
  readonly write: WriteRequest;
  /** The Host door of the Connections that send it. */
  readonly via: WriteDoor;
  /** Hears the moment the first send leaves the phone. */
  readonly sending?: () => void;
}; // id: Request id

export type SayChange = {
  readonly kind: 'say';
  readonly target: ConversationTarget;
  /** The Say, with its Request id, which is the Entry's id: the Host answers a second send of it with the first answer. */
  readonly say: SayRequest;
  readonly via: SayDoor;
  /** Hears the moment the first send leaves the phone. */
  readonly sending?: () => void;
}; // id: Request id

/** Edits of one Window's Browser Tabs. */
export type EditChange = {
  readonly kind: 'edit-tabs';
  /** The Window's id. One edit Lane for each. */
  readonly target: string;
  readonly write: WriteRequest;
  readonly via: WriteDoor;
}; // id: Request id

/** One change to the Host. */
export type Change = KeysChange | VerbChange | WriteChange | SayChange | EditChange;

export type EntryId = string & { readonly __brand: 'EntryId' };

export type EntryState =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'sent'; readonly at: number; readonly tries: number }
  | { readonly kind: 'confirmed'; readonly answer: unknown }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'in-doubt'; readonly reason: string }
  | { readonly kind: 'held'; readonly reasons: readonly HoldReason[] }
  | { readonly kind: 'dropped'; readonly reason: string };

/** What the Attach tells every Lane about its Connection. */
export type LinkEvent = { readonly kind: 'connected' } | { readonly kind: 'lost' };

/** The clock and the limits that a step may read. A kind takes the parts it needs. */
export interface LaneContext {
  readonly now: number;
  readonly ttlMs: number;
  /** The most text bytes in one Batch, which keeps a line below what tmux can parse. */
  readonly maxBatchBytes: number;
  /** The Seq that a Batch takes if this step writes a new one. */
  readonly nextSeq: number;
}

/** An effect that ends an entry. The runtime tells whoever waits for it. */
export interface Settled {
  readonly kind: 'settled';
}

/**
 * The rules of one Lane kind. Pure: no clock, no promise and no I/O. The
 * Outbox runs the effects and feeds the answers back in as events.
 */
export interface LaneRule<S, E, F> {
  /**
   * What the Lane does with an entry that a break caught: `ask-first` reads
   * what the Host did before it sends, `send-again` sends the same entry with
   * the same idempotency key, `hold-for-you` waits for the user.
   */
  readonly afterBreak: 'ask-first' | 'send-again' | 'hold-for-you';
  step(state: S, event: E | LinkEvent, ctx: LaneContext): { state: S; effects: readonly (F | Settled)[] };
  view(state: S, id: EntryId): EntryState;
}
