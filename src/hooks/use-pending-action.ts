import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { check as checked, ended, IDLE, reached, send, type HostWrite, type HostWriteStep } from '@/domain/host-write';
import type { HostWriteWords } from '@/domain/host-write';
import { actionOf, leftEnd, type PendingAction, type Placeholder, type Policy, type Target } from '@/domain/pending-action';
import type { ServerConnections } from '@/ssh/host-call';
import { deviceHostStore } from '@/storage/device-store';
import { findEnabledHost, type Host } from '@/storage/records';
import type { Ask } from '@/topics/ask';
import { endOfThrow, InDoubt, Refusal, runAsk, type Outcome } from '@/topics/run-ask';
import type { Intent } from '@/topics/request';

import { postLeftWrite } from './left-writes';

export { endOfThrow };

/** What the code of a Pending Action gets while it runs. */
export interface PendingRun {
  /** Moves the action on. `sending` must come before the first command that changes the Host. */
  step(next: Exclude<HostWriteStep, 'connecting' | 'checking'>): void;
  /** Ends the run as failed: nothing changed, or the Host said no. `fields` puts reasons under their fields. */
  refuse(reason: string, fields?: Readonly<Record<string, string>>): never;
  /** Ends the run as unsure: the Host answered that the change may have happened (a Request in doubt). */
  unsure(reason: string): never;
  /** Whether the screen that started the run is gone. A run that opens something on the screen does not, once it is. */
  gone(): boolean;
}

/** What a start shows in the frame of the tap. */
export interface Shown {
  placeholder: Placeholder;
  /**
   * The write's own words. When its screen is gone before it ends, they make its
   * Event (N2). With none, an end after you left shows nothing.
   */
  words?: HostWriteWords;
  /** Opens the sheet again with the values that were sent: Edit again, on the Event of a refusal. */
  again?: () => void;
}

/** How a run ended and what it gave, or undefined when it was ignored, the screen is gone or a newer start owns the Target. */
export type Result<T> = { end: HostWrite; value?: T } | undefined;

/** What the run gave, or undefined unless it ended done. */
export const valueOf = <T,>(result: Result<T>): T | undefined => (result?.end.kind === 'idle' ? result.value : undefined);

/** A run that ends as an `Outcome`: nothing is thrown to say how it ended. `step` and `gone` are what a run needs from the runner. */
export type Attempt<T> = (run: Pick<PendingRun, 'step' | 'gone'>) => Promise<Outcome<T>>;

/** A run that ends by throwing, as `PendingRun` lets it: wrapped to end as an `Outcome`. */
const throwing = <T,>(attempt: (run: PendingRun) => Promise<T>): Attempt<T> => async (run) => {
  try {
    return { end: { kind: 'done' }, value: await attempt({
      ...run,
      refuse: (reason, fields) => { throw new Refusal(reason, fields); },
      unsure: (reason) => { throw new InDoubt(reason); },
    }) };
  } catch (error) {
    return { end: endOfThrow(error) };
  }
};

/** The runner of the Pending Actions of one screen, one for each Target. Its functions stay the same between renders. */
export interface PendingActions {
  /** Whether a Pending Action of `target` holds it now. It reads the state the last start left, not the render's. */
  busy(target: Target): boolean;
  /**
   * Starts `attempt` for `target`, as its policy lets it. Resolves to how it ended,
   * or undefined when the start was ignored or the screen is gone.
   */
  start<T>(target: Target, policy: Policy, attempt: (run: PendingRun) => Promise<T>, shown: Shown): Promise<Result<T>>;
  /** Like `start`, for a run that ends as an `Outcome`, as `runAsk` does. */
  startAsk<T>(target: Target, policy: Policy, attempt: Attempt<T>, shown: Shown): Promise<Result<T>>;
  /** Finds out whether an unsure action reached the Host. `probe` refuses when it did not. */
  check<T>(target: Target, probe: (run: PendingRun) => Promise<T>): Promise<Result<T>>;
  /** Like `check`, for a run that ends as an `Outcome`. */
  checkAsk<T>(target: Target, probe: Attempt<T>): Promise<Result<T>>;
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
  // What each Target's last start showed, for the Event of an end that comes after the screen is gone.
  const shownBy = useRef(new Map<Target, Shown>());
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

    const run = async <T,>(target: Target, begin: HostWrite | null, attempt: Attempt<T>): Promise<Result<T>> => {
      if (begin === null) return undefined;
      const ticket = (tickets.current.get(target) ?? 0) + 1;
      tickets.current.set(target, ticket);
      const mine = () => tickets.current.get(target) === ticket;
      move(target, begin);
      const { end, value } = await attempt({
        step: (next) => { if (mine()) move(target, reached(at(target), next)); },
        gone: () => !present.current,
      });
      if (!mine()) return undefined;
      const last = ended(at(target), end, now());
      move(target, last);
      if (end.kind === 'done') done.current?.();
      const shown = shownBy.current.get(target);
      if (!present.current && shown?.words) {
        const told = leftEnd(last, shown.words);
        if (told) postLeftWrite(told, shown.again);
      }
      return present.current ? { end: last, value } : undefined;
    };

    // `newest-wins` starts over a running or an unsure action of the Target.
    const first = (target: Target, policy: Policy) =>
      policy === 'newest-wins' ? send(IDLE, now()) : send(at(target), now());
    const show = (target: Target, shown: Shown) => {
      shownBy.current.set(target, shown);
      setPlaceholders((all) => new Map(all).set(target, shown.placeholder));
    };
    const startAsk: PendingActions['startAsk'] = async (target, policy, attempt, shown) => {
      const begin = first(target, policy);
      if (begin !== null) show(target, shown);
      return run(target, begin, attempt);
    };

    return {
      busy: (target) => send(at(target), 0) === null,
      start: (target, policy, attempt, shown) => startAsk(target, policy, throwing(attempt), shown),
      startAsk,
      check: (target, probe) => run(target, checked(at(target), now()), throwing(probe)),
      checkAsk: (target, probe) => run(target, checked(at(target), now()), probe),
      startAndReport: async (target, attempt, shown) => {
        const begin = first(target, 'one-at-a-time');
        if (begin !== null) show(target, shown);
        const result = await run(target, begin, throwing(attempt));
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
  /** The saved Host's name, once it is read. Null without a `hostId`. */
  hostName: string | null;
  /**
   * Starts `ask`: a Change, a Host Read, or a sequence of them (`ask.ts`). With
   * no Placeholder it does not start: a tap changes the screen in its own
   * frame. Resolves to what the ask gave, or undefined unless it ended done.
   */
  start<T extends A>(ask: Ask<T>, shown: Shown): Promise<T | undefined>;
  /** Starts the last ask again. */
  retry(): Promise<A | undefined>;
  /** Finds out whether an unsure action reached the Host: `ask` is a read, and a `Stop` says it did not. */
  check<T extends A>(ask: Ask<T>): Promise<T | undefined>;
  dismiss(): void;
  busy(): boolean;
}

/** What `usePendingAction` needs to take a Host's asks. A Pending Action of the Attach needs none. */
export interface PendingOptions {
  /** The saved Host that Host asks go to. The Host is loaded before each run. */
  hostId?: string;
  now?: () => number;
  /** The Connections that a Change goes out on. A test passes its own. */
  connections?: ServerConnections;
}

/**
 * One Target's Pending Action, under `policy`. Use it for what a tap asks of
 * the Host, or of the Attach, and show `state`: a sheet gives it to SheetWrite.
 * `start` takes the ask as a value (D9, A1): a Change, a Host Read, or the
 * steps of one tap in a sequence, so the screen's own code never calls the
 * Host or ends a run by throwing.
 */
export function usePendingAction<A = unknown>(target: Target, policy: Policy, options: PendingOptions = {}): UsePendingAction<A> {
  const { hostId, now, connections } = options;
  const { api, states, placeholders } = usePendingActions(now);
  const last = useRef<{ ask: Ask<A>; shown: Shown } | null>(null);
  // The Request id that a Try again of the same Change keeps.
  const intent = useRef<Intent | null>(null);
  const [answer, setAnswer] = useState<{ value: A } | null>(null);
  const [hostName, setHostName] = useState<string | null>(null);
  const present = useRef(true);
  useEffect(() => {
    present.current = true;
    return () => { present.current = false; };
  }, []);
  useEffect(() => {
    if (hostId === undefined) return;
    void loadHost(hostId).then((host) => { if (present.current && host) setHostName(host.displayName); });
  }, [hostId]);

  const attemptOf = useCallback(<T,>(ask: Ask<T>): Attempt<T> => (run) => runAsk(ask, {
    host: () => (hostId === undefined ? Promise.resolve(undefined) : loadHost(hostId)),
    step: run.step,
    gone: run.gone,
    intent,
    connections,
  }), [hostId, connections]);

  const start = useCallback(async <T extends A>(ask: Ask<T>, shown: Shown): Promise<T | undefined> => {
    last.current = { ask, shown };
    setAnswer(null);
    const result = await api.startAsk(target, policy, attemptOf(ask), shown);
    if (result?.end.kind === 'idle') setAnswer({ value: result.value as A });
    return valueOf(result);
  }, [api, target, policy, attemptOf]);
  const retry = useCallback(() => (last.current ? start(last.current.ask, last.current.shown) : Promise.resolve(undefined)), [start]);
  const check = useCallback(async <T extends A>(ask: Ask<T>) => valueOf(await api.checkAsk(target, attemptOf(ask))), [api, target, attemptOf]);
  const dismiss = useCallback(() => { setAnswer(null); api.dismiss(target); }, [api, target]);
  const busy = useCallback(() => api.busy(target), [api, target]);

  const write = states.get(target) ?? IDLE;
  const placeholder = placeholders.get(target) ?? NOTHING;
  return { state: actionOf(write, target, placeholder, answer ?? undefined), write, hostName, start, retry, check, dismiss, busy };
}

const NOTHING: Placeholder = { kind: 'applied' };

/** The saved Host that `hostId` names, as the device store has it now. */
export async function loadHost(hostId: string): Promise<Host | undefined> {
  return findEnabledHost(await deviceHostStore().load(), hostId);
}

