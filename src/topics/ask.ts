/**
 * What a Pending Action asks (D9, A1): the Host's side of one tap, as values.
 *
 * `usePendingAction(...).start(ask, shown)` takes one of these and drives it,
 * so the code of a screen never calls the Host itself. A `ReadAsk` is a Host
 * Read on the Host door. A `ChangeAsk` is a Host Write that goes into the
 * Host's Outbox as an Entry, and the action is the screen's view of that
 * Entry. A tap that needs more than one step is a sequence (`then`): a read of
 * the Listing, then a write, then the Attach. A step that is not a Host Call,
 * such as the Attach, is a `LocalAsk`. A step that ends the action early, such
 * as a refusal, is a `Stop`. Nothing here throws to say how it ended, and
 * nothing here does I/O: `run-ask.ts` drives the values.
 */
import type { HostWriteStep } from '@/domain/host-write';
import type { ReadEnd } from '@/ssh/host-call';
import type { Host } from '@/storage/records';

import type { EnvironmentCommand, WriteTarget } from './host-write-request';

/** A read of the Host: `read` goes through `door.read` or `door.firstPush`, and ends as a typed `ReadEnd`. */
export interface ReadAsk<A> {
  readonly kind: 'read';
  readonly read: (host: Host, signal?: AbortSignal) => Promise<ReadEnd<A>>;
}

/** The Host Write of a Change, before the runner gives it its Request id: what to do, and to what. */
export interface WriteSpec {
  readonly command: EnvironmentCommand;
  /** None for a command that takes no target, such as `create`. */
  readonly target?: WriteTarget;
}

/** How a Change ended, as a value. `refused`: the Host made nothing. `in-doubt`: it may have. */
export type ChangeResult<A> =
  | { readonly kind: 'changed'; readonly value: A }
  | { readonly kind: 'refused'; readonly reason: string; readonly failureKind?: string }
  | { readonly kind: 'in-doubt'; readonly reason: string };

/**
 * A Change: one Host Write, which goes into the Outbox. The runner gives it its
 * Request id. Two starts with the same `key` get the same Request id, so a Try
 * again finds what the first one did (ADR 0021); a refusal drops it.
 */
export interface ChangeAsk<R> {
  readonly kind: 'change';
  readonly key: string;
  /** A refusal or an in-doubt end is a value (`ChangeResult`) for the next step, which goes on, and does not stop the action. */
  readonly lenient: boolean;
  /** What the Change does, such as "Rename Session". When it is set, the Log gets how the Host ended it. */
  readonly label?: string;
  /** A reason not to send, asked once the Connection is up: the screen may be gone by then. The action ends as refused with it. */
  readonly unlessGone?: () => string | undefined;
  /** The command and its target. It may ask the Host first, such as for its home folder. A `Stop` ends the action before anything is sent. */
  readonly write: (host: Host) => Promise<WriteSpec | Stop>;
  /** Reads the Host's answer. A throw means the answer cannot be read, and the Host made the change either way. */
  readonly parse: (answer: unknown) => unknown;
  /** Present only to keep `R` in the type. */
  readonly result?: R;
}

export interface LocalHere {
  gone(): boolean;
  /** None when the action has no Host, such as a move of the Attach. */
  host: Host | undefined;
  step(step: Extract<HostWriteStep, 'connecting' | 'sending' | 'attaching'>): void;
}

/** A step that is not a Host Call, such as the Attach. It may end the action early with a `Stop`. */
export interface LocalAsk<A> {
  readonly kind: 'local';
  /** What the screen shows while it runs: `sending` for a write that does not go through the Outbox, `attaching` for the Attach. */
  readonly step: Extract<HostWriteStep, 'connecting' | 'sending' | 'attaching'>;
  /**
   * `gone` is true once the screen that started the action is gone: a run then opens nothing.
   * `step` moves the screen to its next step, such as `sending` once the Connection is up.
   */
  readonly run: (here: LocalHere) => Promise<A | Stop>;
}

/** The action ends here as failed (`refused`: nothing changed, or the Host said no) or as unsure (`unsure`: it may have changed). */
export interface Stop {
  readonly kind: 'stop';
  readonly end: 'refused' | 'unsure';
  readonly reason: string;
  /** Reasons that belong under one field each, for a form. */
  readonly fields?: Readonly<Record<string, string>>;
}

export interface ValueAsk<A> {
  readonly kind: 'value';
  readonly value: A;
}

/** `next` gets what `first` gave, and the Host. The runner drives `first`, then the ask that `next` returns. */
export interface ThenAsk<A> {
  readonly kind: 'then';
  readonly first: Ask<unknown>;
  readonly next: (answer: never, host: Host) => Ask<A>;
}

export type Ask<A> = ReadAsk<A> | ChangeAsk<A> | LocalAsk<A> | ThenAsk<A> | ValueAsk<A> | Stop;

export const readAsk = <A,>(read: ReadAsk<A>['read']): ReadAsk<A> => ({ kind: 'read', read });

/** A Change whose refusal or doubt ends the action as failed or unsure. `parse` reads the Host's answer. */
export const changeAsk = <A,>(spec: { key: string; label?: string; unlessGone?: () => string | undefined; write: ChangeAsk<A>['write']; parse: (answer: unknown) => A }): ChangeAsk<A> =>
  ({ kind: 'change', lenient: false, ...spec });

/** A Change that gives its end as a `ChangeResult`, for a sequence of writes that goes on after a refusal. */
export const tryChange = <A,>(spec: { key: string; label?: string; unlessGone?: () => string | undefined; write: ChangeAsk<A>['write']; parse: (answer: unknown) => A }): ChangeAsk<ChangeResult<A>> =>
  ({ kind: 'change', lenient: true, ...spec });

export const local = <A,>(step: LocalAsk<A>['step'], run: LocalAsk<A>['run']): LocalAsk<A> => ({ kind: 'local', step, run });

export const value = <A,>(of: A): ValueAsk<A> => ({ kind: 'value', value: of });

export const refuse = (reason: string, fields?: Readonly<Record<string, string>>): Stop =>
  ({ kind: 'stop', end: 'refused', reason, ...(fields ? { fields } : {}) });

export const unsure = (reason: string): Stop => ({ kind: 'stop', end: 'unsure', reason });

export const then = <X, A>(first: Ask<X>, next: (answer: X, host: Host) => Ask<A>): ThenAsk<A> =>
  ({ kind: 'then', first: first as Ask<unknown>, next: next as ThenAsk<A>['next'] });
