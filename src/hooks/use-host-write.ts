import { useEffect, useMemo, useRef, useState } from 'react';

import { IDLE, type HostWrite } from '@/domain/host-write';
import { actionOf, type Placeholder } from '@/domain/pending-action';
import { deviceHostStore } from '@/storage/device-store';
import type { Host } from '@/storage/records';
import { findEnabledHost } from '@/storage/records';
import { intentAfter, intentFor, type Intent, type RequestId, type UnknownOutcome } from '@/topics/request';

import { usePendingActions, valueOf, type PendingRun, type Shown } from './use-pending-action';

export { endOfThrow } from './use-pending-action';

/** What a write's code gets while it runs. */
export interface HostWriteRun extends PendingRun {
  host: Host;
}

export interface HostWrites {
  state(target: string): HostWrite;
  /**
   * Whether a write for `target` runs or is unsure now. It reads the state
   * that the last send left, not the render's, so a second tap in the same
   * render sees the first one's write.
   */
  busy(target: string): boolean;
  /** The saved Host's name, once it is read. */
  hostName: string | null;
  /**
   * Sends one write for `target`. Ignored while a write for it runs or is
   * unsure. Resolves to what `attempt` returned, or undefined when the write
   * did not end done or the screen is gone.
   */
  send<T>(target: string, attempt: (run: HostWriteRun) => Promise<T>, shown: Shown): Promise<T | undefined>;
  /** Closes the failed or unsure end of `target`, which its Event shows. A running write stays. */
  dismiss(target: string): void;
  /** Finds out whether an unsure write reached the Host. `probe` refuses when it did not. */
  check<T>(target: string, probe: (run: HostWriteRun) => Promise<T>): Promise<T | undefined>;
  /**
   * Sends one write for a target that reports its end once, as a Topic card
   * does with an alert and a new read of the Listing. Resolves to how it
   * ended, and leaves the target idle; undefined when ignored or the screen is gone.
   */
  sendAndReport(target: string, attempt: (run: HostWriteRun) => Promise<unknown>, shown: Shown): Promise<HostWrite | undefined>;
}

/**
 * The runner of every Host Write on one screen, for one Host: the Pending
 * Actions of `use-pending-action.ts`, with the Host loaded before each run. A
 * second tap on a target is ignored (`one-at-a-time`). `onDone` runs when a write
 * ends done, once its answer is in: Home uses it to show the Listing that the
 * write brought (the Host Server sends that before the answer).
 */
export function useHostWrites(hostId: string, now: () => number = Date.now, onDone?: () => void): HostWrites {
  const { api, states } = usePendingActions(now, onDone);
  const present = useRef(true);
  const [hostName, setHostName] = useState<string | null>(null);
  useEffect(() => {
    present.current = true;
    return () => { present.current = false; };
  }, []);
  useEffect(() => {
    void loadHost(hostId).then((host) => { if (present.current && host) setHostName(host.displayName); });
  }, [hostId]);

  // One object while nothing changes, so a screen can hold its writes in a memoized menu.
  return useMemo((): HostWrites => {
    const withHost = <T,>(attempt: (run: HostWriteRun) => Promise<T>) => async (run: PendingRun) => {
      const host = await loadHost(hostId);
      if (!host) return run.refuse('This Host is no longer saved.');
      return attempt({ ...run, host });
    };
    return {
      state: (target) => states.get(target) ?? IDLE,
      busy: api.busy,
      hostName,
      send: async (target, attempt, shown) => valueOf(await api.start(target, 'one-at-a-time', withHost(attempt), shown)),
      check: async (target, probe) => valueOf(await api.check(target, withHost(probe))),
      dismiss: api.dismiss,
      sendAndReport: (target, attempt, shown) => api.startAndReport(target, withHost(attempt), shown),
    };
  }, [api, states, hostName, hostId]);
}

const ONE = 'one';

/** What a sheet's write shows in the frame of its tap: its own progress row, which SheetWrite and the sheet's notice draw. */
export const SHEET: Shown = { placeholder: { kind: 'row', row: 'sheet', doing: 'Saving' } };

/** A Host's answer to a Request that did not do it: a refusal, or a Request in doubt. */
type Unanswered = { kind: 'failed'; error: string } | UnknownOutcome;

function unanswered(answer: { kind: string }): answer is Unanswered {
  return answer.kind === 'failed' || answer.kind === 'unknown';
}

/**
 * The runner for a sheet, which has one write. `request` sends one Request
 * that the Host answers. What it sends again under the same `key` keeps its
 * Request id, so a Retry finds the work of the first send. A refusal fails
 * the write and a Request in doubt makes it unsure; any other answer goes on
 * to `then`, in the same write, and the write resolves to what `then` gives.
 */
export function useHostWrite(hostId: string) {
  const writes = useHostWrites(hostId);
  const held = useRef<Intent | null>(null);
  const [placeholder, setPlaceholder] = useState<Placeholder>({ kind: 'applied' });
  const write = writes.state(ONE);
  const start = <T,>(attempt: (run: HostWriteRun) => Promise<T>, shown: Shown) => {
    setPlaceholder(shown.placeholder);
    return writes.send(ONE, attempt, shown);
  };
  return {
    write,
    /** What the sheet gives to SheetWrite: the write as a Pending Action of the sheet. */
    state: actionOf<unknown>(write, ONE, placeholder),
    hostName: writes.hostName,
    start,
    check: <T,>(probe: (run: HostWriteRun) => Promise<T>) => writes.check(ONE, probe),
    /** Closes the failed or unsure end that the sheet's Event shows. */
    dismiss: () => writes.dismiss(ONE),
    request: <A extends { kind: string }, T,>(
      key: string,
      ask: (run: HostWriteRun, request: RequestId) => Promise<A>,
      then: (answer: Exclude<A, Unanswered>, run: HostWriteRun) => T | Promise<T>,
      shown: Shown,
    ) =>
      start(async (run) => {
        const intent = intentFor(held.current, key);
        held.current = intent;
        const answer: A | Unanswered = await ask(run, intent.request);
        held.current = intentAfter(intent, answer);
        if (!unanswered(answer)) return then(answer as Exclude<A, Unanswered>, run);
        return answer.kind === 'failed' ? run.refuse(answer.error) : run.unsure(answer.message);
      }, shown),
  };
}

async function loadHost(hostId: string): Promise<Host | undefined> {
  return findEnabledHost(await deviceHostStore().load(), hostId);
}
