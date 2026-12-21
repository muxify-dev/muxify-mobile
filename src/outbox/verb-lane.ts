import type { EntryState, LaneRule } from './entry';

/** The number of one Session verb. One count for each Attach, which only grows. */
export type Op = number & { readonly __brand: 'Op' };

/** A change to a Session, not input to a Pane, so it is not on a Lane. */
export type Verb =
  | { readonly kind: 'split'; readonly direction: 'right' | 'down' }
  | { readonly kind: 'new-window' };

export interface SentVerb {
  readonly op: Op;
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
  | ({ readonly kind: 'tapped'; readonly verb: Verb; readonly session: string } & VerbServer)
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

/**
 * A verb that tmux ran, as the read says. Which Pane it made is what the line
 * recorded; a line that could not record it (tmux below 3.2) was read right
 * after the verb, when the active Pane is the one it made.
 */
function ranOutcome(sent: SentVerb, answer: Extract<VerbAnswer, { kind: 'read' }>): Outcome {
  const paneId = answer.madePane ?? (sent.guarded ? null : answer.activePane);
  return paneId === null ? { kind: 'dropped', reason: 'tmux ran it but did not say which Pane it made' } : { kind: 'made', paneId };
}

/** The rules of the guard. Pure: the runner below does what the effects ask. */
export function step(guard: Guard, event: GuardEvent): { guard: Guard; effects: GuardEffect[] } {
  const { phase } = guard;
  const idle = (...effects: GuardEffect[]) => ({ guard: { ...guard, phase: { kind: 'idle' } as const }, effects });
  const same = { guard, effects: [] };

  switch (event.kind) {
    case 'tapped': {
      if (phase.kind !== 'idle') return same;
      const { verb, session, guarded, serverPid } = event;
      const sent: SentVerb = { op: guard.nextOp, verb, session, guarded, serverPid };
      return {
        guard: { nextOp: (guard.nextOp + 1) as Op, phase: { kind: 'sending', sent, again: false } },
        effects: [{ kind: 'send', sent }],
      };
    }

    case 'answered': {
      const { answer } = event;
      if (phase.kind === 'sending') {
        const { sent } = phase;
        if (answer.kind === 'read' && answer.held >= sent.op) {
          const ran = ranOutcome(sent, answer);
          return idle(...(ran.kind === 'dropped' ? [{ kind: 'say' as const, line: `${label(sent)} ${ran.reason}` }] : []), {
            kind: 'settled',
            op: sent.op,
            outcome: ran,
          });
        }
        const error =
          answer.kind === 'gone' ? 'the Session is gone' : (answer.error ?? 'tmux did not run it');
        return idle(
          { kind: 'say', line: `${label(sent)} refused: ${error}` },
          { kind: 'settled', op: sent.op, outcome: { kind: 'refused', error } },
        );
      }
      if (phase.kind === 'checking') {
        const { sent } = phase;
        if (answer.kind === 'read' && answer.serverPid !== sent.serverPid) {
          const reason = 'the tmux server started again';
          return idle(
            { kind: 'say', line: `${label(sent)} dropped: ${reason}` },
            { kind: 'settled', op: sent.op, outcome: { kind: 'dropped', reason } },
          );
        }
        if (answer.kind === 'read' && answer.held < sent.op) {
          return {
            guard: { ...guard, phase: { kind: 'sending', sent, again: true } },
            effects: [
              { kind: 'say', line: `${label(sent)} did not run before the break; sending it again` },
              { kind: 'send', sent },
            ],
          };
        }
        if (answer.kind === 'read') {
          const ran = ranOutcome(sent, answer);
          return idle(
            { kind: 'say', line: `${label(sent)} ran before the break${ran.kind === 'dropped' ? `, but ${ran.reason}` : ''}` },
            { kind: 'settled', op: sent.op, outcome: ran },
          );
        }
        const reason = answer.kind === 'gone' ? 'the Session is gone' : `the Session's Op did not read: ${answer.error}`;
        return idle(
          { kind: 'say', line: `${label(sent)} dropped: ${reason}` },
          { kind: 'settled', op: sent.op, outcome: { kind: 'dropped', reason } },
        );
      }
      return same;
    }

    case 'lost': {
      if (phase.kind === 'checking') return { guard: { ...guard, phase: { kind: 'kept', sent: phase.sent } }, effects: [] };
      if (phase.kind !== 'sending') return same;
      const { sent } = phase;
      if (!sent.guarded) {
        const reason = 'tmux is older than 3.2 and cannot refuse a copy, so it is not sent again';
        return idle(
          { kind: 'say', line: `${label(sent)} dropped: ${reason}` },
          { kind: 'settled', op: sent.op, outcome: { kind: 'dropped', reason } },
        );
      }
      return {
        guard: { ...guard, phase: { kind: 'kept', sent } },
        effects: [
          { kind: 'say', line: `${label(sent)} waits for the Connection to learn if tmux ran it` },
          { kind: 'settled', op: sent.op, outcome: { kind: 'waits' } },
        ],
      };
    }

    case 'deadline': {
      if (phase.kind !== 'sending' || phase.sent.op !== event.op || phase.doubt) return same;
      const reason = 'tmux did not answer in time';
      return {
        guard: { ...guard, phase: { ...phase, doubt: true } },
        effects: [
          { kind: 'say', line: `${label(phase.sent)} has no answer in time: in doubt` },
          { kind: 'doubt', op: phase.sent.op, reason },
          { kind: 'settled', op: phase.sent.op, outcome: { kind: 'waits' } },
        ],
      };
    }

    case 'connected': {
      if (phase.kind !== 'kept') return same;
      return { guard: { ...guard, phase: { kind: 'checking', sent: phase.sent } }, effects: [{ kind: 'read', sent: phase.sent }] };
    }
  }
}

/**
 * The verb Lane as a `LaneRule`. After a break it asks first: a new Connection
 * reads the Session's Op, and sends the verb again only when tmux did not run it.
 */
export const verbRule: LaneRule<Guard, GuardEvent, GuardEffect> = {
  afterBreak: 'ask-first',
  step: (guard, event) => {
    const next = step(guard, event);
    return { state: next.guard, effects: next.effects };
  },
  view: (guard) => {
    const { phase } = guard;
    return phase.kind === 'idle' ? { kind: 'waiting' } : { kind: 'sent', at: 0, tries: phase.kind === 'sending' && phase.again ? 2 : 1 } satisfies EntryState;
  },
};
