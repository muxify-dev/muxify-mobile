import { useEffect, useMemo, useRef, useState } from 'react';

import { IDLE, type HostWrite, type HostWriteWords } from '@/domain/host-write';
import type { Host } from '@/storage/records';

import { loadHost, usePendingAction, usePendingActions, valueOf, type PendingRun, type Shown } from './use-pending-action';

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

/** What a sheet's write shows, and tells once the sheet is closed: its own words, and what Edit again opens. */
export const sheetShown = (words: HostWriteWords, again?: () => void): Shown => ({ ...SHEET, words, again });

/**
 * The Pending Action of a sheet, which has one write (`usePendingAction`) with
 * the saved Host's name. A sheet starts it with an ask: a Change, a Host Read,
 * or a sequence of them (`ask.ts`). What it sends again under the same `key`
 * keeps its Request id, so a Retry finds the work of the first send.
 */
export function useHostWrite(hostId: string) {
  const action = usePendingAction<unknown>(ONE, 'one-at-a-time', { hostId });
  return {
    write: action.write,
    /** What the sheet gives to SheetWrite: the write as a Pending Action of the sheet. */
    state: action.state,
    hostName: action.hostName,
    busy: action.busy,
    start: action.start,
    check: action.check,
    /** Closes the failed or unsure end that the sheet's Event shows. */
    dismiss: action.dismiss,
  };
}
