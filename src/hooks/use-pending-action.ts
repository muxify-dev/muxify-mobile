import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { check as checked, ended, IDLE, reached, send, type HostWrite, type HostWriteEnd, type HostWriteStep } from '@/domain/host-write';
import { actionOf, type PendingAction, type Placeholder, type Policy, type Target } from '@/domain/pending-action';
import { describeConnectionFailure } from '@/tmux/disconnect-reason';
import { WriteOutcomeUnknown } from '@/topics/request';

/** What the code of a Pending Action gets while it runs. */
export interface PendingRun {
  /** Moves the action on. `sending` must come before the first command that changes the Host. */
  step(next: Exclude<HostWriteStep, 'connecting' | 'checking'>): void;
  /** Ends the run as failed: nothing changed, or the Host said no. `fields` puts reasons under their fields. */
  refuse(reason: string, fields?: Readonly<Record<string, string>>): never;
  /** Ends the run as unsure: the Host answered that the change may have happened (a Request in doubt). */
  unsure(reason: string): never;
}

/** What a start shows in the frame of the tap. */
export interface Shown {
  placeholder: Placeholder;
}

export class Refusal extends Error {
  constructor(readonly reason: string, readonly fields?: Readonly<Record<string, string>>) {
    super(reason);
  }
}

export class InDoubt extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** How a run that threw ended: refused, unknown, or a break that the step decides. */
export function endOfThrow(error: unknown): HostWriteEnd {
  if (error instanceof Refusal) return { kind: 'refused', reason: error.reason, fields: error.fields };
  if (error instanceof InDoubt) return { kind: 'unknown', reason: error.reason };
  if (error instanceof WriteOutcomeUnknown) {
    const reason = describeConnectionFailure(error.cause);
    return { kind: 'unknown', reason: error.resent ? `${reason} It did not answer a second send of the same Request either.` : reason };
  }
  return { kind: 'threw', reason: describeConnectionFailure(error) };
}

/** How a run ended and what it gave, or undefined when it was ignored, the screen is gone or a newer start owns the Target. */
export type Result<T> = { end: HostWrite; value?: T } | undefined;

/** What the run gave, or undefined unless it ended done. */
export const valueOf = <T,>(result: Result<T>): T | undefined => (result?.end.kind === 'idle' ? result.value : undefined);

/** The runner of the Pending Actions of one screen, one for each Target. Its functions stay the same between renders. */
export interface PendingActions {
  /** Whether a Pending Action of `target` holds it now. It reads the state the last start left, not the render's. */
  busy(target: Target): boolean;
  /**
   * Starts `attempt` for `target`, as its policy lets it. Resolves to how it ended,
   * or undefined when the start was ignored or the screen is gone.
   */
  start<T>(target: Target, policy: Policy, attempt: (run: PendingRun) => Promise<T>, shown: Shown): Promise<Result<T>>;
  /** Finds out whether an unsure action reached the Host. `probe` refuses when it did not. */
  check<T>(target: Target, probe: (run: PendingRun) => Promise<T>): Promise<Result<T>>;
  /** Like `start`, for a Target that reports its end once: resolves to how it ended, and leaves the Target idle. */
  startAndReport(target: Target, attempt: (run: PendingRun) => Promise<unknown>, shown: Shown): Promise<HostWrite | undefined>;
  /** Closes the failed or unsure end of `target`, which its Event shows. A running one stays. */
  dismiss(target: Target): void;
}

/**
 * The runner of every Pending Action on one screen. It owns the state of each
 * Target, applies its policy to a second tap, stops at an unmount, and turns a
 * break into failed or unsure from the step it happened in. `onDone` runs when
 * an action ends done, once its answer is in.
 */
export function usePendingActions(now: () => number = Date.now, onDone?: () => void) {
  const [states, setStates] = useState<ReadonlyMap<Target, HostWrite>>(new Map());
  const [placeholders, setPlaceholders] = useState<ReadonlyMap<Target, Placeholder>>(new Map());
  const current = useRef(states);
  const present = useRef(true);
  // Each start takes a ticket, so the end of a replaced start of a `newest-wins` Target changes nothing.
  const tickets = useRef(new Map<Target, number>());
  // The caller's latest `onDone`, so a new one does not make a new runner.
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    present.current = true;
    return () => { present.current = false; };
  }, []);

  const api = useMemo((): PendingActions => {
    const move = (target: Target, next: HostWrite) => {
      const all = new Map(current.current);
      if (next.kind === 'idle') all.delete(target);
      else all.set(target, next);
      current.current = all;
      if (present.current) setStates(all);
    };
    const at = (target: Target) => current.current.get(target) ?? IDLE;

    const run = async <T,>(target: Target, begin: HostWrite | null, attempt: (run: PendingRun) => Promise<T>): Promise<Result<T>> => {
      if (begin === null) return undefined;
      const ticket = (tickets.current.get(target) ?? 0) + 1;
      tickets.current.set(target, ticket);
      const mine = () => tickets.current.get(target) === ticket;
      move(target, begin);
      let end: HostWriteEnd;
      let value: T | undefined;
      try {
        value = await attempt({
          step: (next) => { if (mine()) move(target, reached(at(target), next)); },
          refuse: (reason, fields) => { throw new Refusal(reason, fields); },
          unsure: (reason) => { throw new InDoubt(reason); },
        });
        end = { kind: 'done' };
      } catch (error) {
        end = endOfThrow(error);
      }
      if (!mine()) return undefined;
      const last = ended(at(target), end, now());
      move(target, last);
      if (end.kind === 'done') done.current?.();
      return present.current ? { end: last, value } : undefined;
    };

    // `newest-wins` starts over a running or an unsure action of the Target.
    const first = (target: Target, policy: Policy) =>
      policy === 'newest-wins' ? send(IDLE, now()) : send(at(target), now());
    const show = (target: Target, shown: Shown) => setPlaceholders((all) => new Map(all).set(target, shown.placeholder));

    return {
      busy: (target) => send(at(target), 0) === null,
      start: async (target, policy, attempt, shown) => {
        const begin = first(target, policy);
        if (begin !== null) show(target, shown);
        return run(target, begin, attempt);
      },
      check: (target, probe) => run(target, checked(at(target), now()), probe),
      startAndReport: async (target, attempt, shown) => {
        const begin = first(target, 'one-at-a-time');
        if (begin !== null) show(target, shown);
        const result = await run(target, begin, attempt);
        if (result) move(target, IDLE);
        return result?.end;
      },
      dismiss: (target) => {
        const write = current.current.get(target);
        if (write && write.kind !== 'running') move(target, IDLE);
      },
    };
  }, [now]);

  return { api, states, placeholders };
}

/** The Pending Action of one Target. The functions stay the same between renders; only `state` and `write` change. */
export interface UsePendingAction<A> {
  state: PendingAction<A>;
  /** The Host Write state under `state`, which the screen's notice reads. */
  write: HostWrite;
  /** Starts `run`. With no Placeholder it does not start: a tap changes the screen in its own frame. */
  start(run: (run: PendingRun) => Promise<A>, shown: Shown): Promise<A | undefined>;
  /** Starts the last `run` again. */
  retry(): Promise<A | undefined>;
  check(probe: (run: PendingRun) => Promise<A>): Promise<A | undefined>;
  dismiss(): void;
  busy(): boolean;
}

/**
 * One Target's Pending Action, under `policy`. Use it for what a tap asks of
 * the Host, or of the Attach, and show `state`: a sheet gives it to SheetWrite.
 */
export function usePendingAction<A>(target: Target, policy: Policy, now?: () => number): UsePendingAction<A> {
  const { api, states, placeholders } = usePendingActions(now);
  const last = useRef<{ run: (run: PendingRun) => Promise<A>; shown: Shown } | null>(null);
  const [answer, setAnswer] = useState<{ value: A } | null>(null);

  const start = useCallback<UsePendingAction<A>['start']>(async (run, shown) => {
    last.current = { run, shown };
    setAnswer(null);
    const result = await api.start(target, policy, run, shown);
    if (result?.end.kind === 'idle') setAnswer({ value: result.value as A });
    return valueOf(result);
  }, [api, target, policy]);
  const retry = useCallback(() => (last.current ? start(last.current.run, last.current.shown) : Promise.resolve(undefined)), [start]);
  const check = useCallback<UsePendingAction<A>['check']>(async (probe) => valueOf(await api.check(target, probe)), [api, target]);
  const dismiss = useCallback(() => { setAnswer(null); api.dismiss(target); }, [api, target]);
  const busy = useCallback(() => api.busy(target), [api, target]);

  const write = states.get(target) ?? IDLE;
  const placeholder = placeholders.get(target) ?? NOTHING;
  return { state: actionOf(write, target, placeholder, answer ?? undefined), write, start, retry, check, dismiss, busy };
}

const NOTHING: Placeholder = { kind: 'applied' };
