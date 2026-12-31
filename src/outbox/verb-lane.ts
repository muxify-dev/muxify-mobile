import { stepLane } from '@/tmux/native-control';

import type { EntryState, LaneRule } from './entry';

/** The number of one Session verb. One count for each Attach, which only grows. */
export type Op = number & { readonly __brand: 'Op' };

/** A split or New Window uses the verb Lane of its Session. */
export type Verb =
  | { readonly kind: 'split'; readonly direction: 'right' | 'down' }
  | { readonly kind: 'new-window' };

export interface SentVerb {
  readonly op: Op;
  readonly tappedAt: number;
  readonly verb: Verb;
  /** The Session target at the tap: its id when the Attach knows it, so a rename does not lose it. */
  readonly session: string;
  /** False on tmux below 3.2, which cannot refuse a copy of the line. */
  readonly guarded: boolean;
  /**
   * The pid of the tmux server at the tap. A server that started again can
   * give a new Session the same id, and its Op reads as 0. Null when unknown.
   */
  readonly serverPid: number | null;
}

/** The tmux server of a Connection, as a tap records it. */
export interface VerbServer {
  readonly guarded: boolean;
  readonly serverPid: number | null;
}

/** What tmux said to a verb line, or to a read of the Session's Op. */
export type VerbAnswer =
  | {
      readonly kind: 'read';
      readonly held: number;
      readonly serverPid: number;
      readonly error: string | null;
      /** The Pane the Session's Op made, when a guarded line recorded it. */
      readonly madePane: string | null;
      /** The Pane active now. Only right after the verb is it the one the verb made. */
      readonly activePane: string | null;
    }
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly error: string };

export type GuardPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'waiting' | 'verifying'; readonly sent: SentVerb }
  /** The line is on its way on this Connection. `again`: a new Connection sends it a second time. */
  | { readonly kind: 'sending'; readonly sent: SentVerb; readonly again: boolean; readonly doubt?: true }
  /** The Connection broke before tmux answered. */
  | { readonly kind: 'kept'; readonly sent: SentVerb }
  /** A new Connection reads the Session's Op before it sends anything. */
  | { readonly kind: 'checking'; readonly sent: SentVerb };

/** One unconfirmed verb at a time. */
export interface Guard {
  readonly nextOp: Op;
  readonly phase: GuardPhase;
}

export type GuardEvent =
  | ({ readonly kind: 'tapped'; readonly verb: Verb; readonly session: string; readonly connected?: boolean; readonly tappedAt?: number } & VerbServer)
  | { readonly kind: 'expired'; readonly op: Op }
  | { readonly kind: 'answered'; readonly answer: VerbAnswer }
  | { readonly kind: 'lost' }
  | { readonly kind: 'connected' }
  /** The line of `op` has had no answer for its Deadline (`DEADLINE_MS.verb`): it is in doubt, never failed. */
  | { readonly kind: 'deadline'; readonly op: Op };

/**
 * What became of a tap. Its promise reports every one but `dropped` as it
 * ends, and the fate of a verb that was kept for a break arrives after it.
 */
export type Outcome =
  /** tmux ran it, and `paneId` is the Pane it made: the new Pane of a split, the first Pane of a New Window. */
  | { readonly kind: 'made'; readonly paneId: string }
  /** The Connection broke before tmux answered. The verb is kept, and its fate comes with the next Connection. */
  | { readonly kind: 'waits' }
  | { readonly kind: 'refused'; readonly error: string }
  /** It will never run, or ran and left no Pane to name. */
  | { readonly kind: 'dropped'; readonly reason: string };

/** How a verb ended: every Outcome but `waits`, which is not an end. Each tap gets exactly one. */
export type VerbFate = Exclude<Outcome, { readonly kind: 'waits' }>;

export type VerbProgress = 'waiting' | 'sending' | 'unknown';
export interface VerbWatch {
  signal: AbortSignal;
  show(progress: VerbProgress): void;
  /** The number that the Attach gives the tap, for `frontMake`. */
  tapped?(tap: number): void;
}

/** What a split needs besides its Verb, read when it is sent. */
export interface SplitHow {
  /** The new Pane takes the whole Window. */
  zoomed: boolean;
  /** The Pane to split. Absent: the active one. */
  pane?: string;
}

export type GuardEffect =
  | { readonly kind: 'send'; readonly sent: SentVerb }
  | { readonly kind: 'read'; readonly sent: SentVerb }
  | { readonly kind: 'settled'; readonly op: Op; readonly outcome: Outcome }
  | { readonly kind: 'say'; readonly line: string }
  /** The verb is in doubt: its Entry says so, and a late answer from tmux still ends it. */
  | { readonly kind: 'doubt'; readonly op: Op; readonly reason: string };

export const IDLE: Guard = { nextOp: 1 as Op, phase: { kind: 'idle' } };

export function describeVerb(verb: Verb): string {
  return verb.kind === 'split' ? `split ${verb.direction}` : 'New Window';
}

function label(sent: SentVerb): string {
  return `Op ${sent.op} (${describeVerb(sent.verb)} in ${sent.session})`;
}

function report(phase: GuardPhase, event: GuardEvent, effects: GuardEffect[]): string | null {
  if (phase.kind === 'idle' || !effects.length) return null;
  const name = label(phase.sent);
  const first = effects[0];
  if (first.kind === 'send' && phase.kind === 'checking') return `${name} did not run before the break; sending it again`;
  if (first.kind === 'doubt') return `${name} has no answer in time: in doubt`;
  if (first.kind !== 'settled') return null;
  const result = first.outcome;
  if (result.kind === 'waits') return `${name} waits for the Connection to learn if tmux ran it`;
  if (result.kind === 'refused') return `${name} refused: ${result.error}`;
  if (phase.kind === 'checking' && event.kind === 'answered' && event.answer.kind === 'read' &&
      event.answer.serverPid === phase.sent.serverPid && event.answer.held >= phase.sent.op) {
    return `${name} ran before the break${result.kind === 'dropped' ? `, but ${result.reason}` : ''}`;
  }
  if (result.kind !== 'dropped') return null;
  return phase.kind === 'sending' && event.kind === 'answered'
    ? `${name} ${result.reason}`
    : `${name} dropped: ${result.reason}`;
}

export function step(guard: Guard, event: GuardEvent, now = 0): { guard: Guard; effects: GuardEffect[] } {
  const { phase, nextOp, effects }: Guard & { effects: GuardEffect[] } =
    JSON.parse(stepLane(JSON.stringify({ lane: 'split', ...guard, event, now })));
  const line = report(guard.phase, event, effects);
  if (line) effects.unshift({ kind: 'say', line });
  return { guard: { phase, nextOp }, effects };
}

/**
 * The verb Lane as a `LaneRule`. After a break it asks first: a new Connection
 * reads the Session's Op, and sends the verb again only when tmux did not run it.
 */
export const verbRule: LaneRule<Guard, GuardEvent, GuardEffect> = {
  afterBreak: 'ask-first',
  step: (guard, event, { now }) => {
    const next = step(guard, event, now);
    return { state: next.guard, effects: next.effects };
  },
  view: (guard) => {
    const { phase } = guard;
    return phase.kind === 'idle' || phase.kind === 'waiting' || phase.kind === 'verifying' ? { kind: 'waiting' } : { kind: 'sent', at: phase.sent.tappedAt, tries: phase.kind === 'sending' && phase.again ? 2 : 1 } satisfies EntryState;
  },
};
