import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import {
  answered, ask, ANNOUNCE_AFTER_MS, cancel, failed, forget, isPending, retry, unasked,
  type HostRead, type HostReadError,
} from '@/domain/host-read';
import { systemClock, type Timer } from '@/lib/clock';
import { readFailed, type ReadEnd } from '@/ssh/host-call';

export interface HostReadOptions<K, D> {
  /**
   * Asks the Host, and ends as a typed `ReadEnd`: its answer, or why there is
   * none. When `signal` aborts, it cancels its Host Server call
   * (`cancelOnAbort`), so the Host stops the work of a replaced read.
   */
  read(key: K, signal: AbortSignal): Promise<ReadEnd<D>>;
  /** How long an ask of `key` waits before the read is sent. The progress line does not wait. Try again never waits. */
  debounceMs?(key: K): number;
  /** A search can let the previous query finish while the latest one runs. */
  overlap?: boolean;
  /** What VoiceOver says when a slow read ends with `data`, such as "4 results". A slow failure says its reason. */
  announce?(data: D): string | null;
}

export interface HostReadHandle<K, D> {
  /** True from the render of the ask until the answer or the failure. */
  isPending: boolean;
  /** The last answer, which stays on screen through a newer ask. */
  data: D | undefined;
  /** The key that `data` answers. */
  dataKey: K | undefined;
  error: HostReadError<K> | null;
  /** Asks from the event handler of the tap or keystroke, so `isPending` is true in its render. */
  ask(key: K): void;
  /** Asks the newest key again at once. Ignored while a read runs. */
  retry(): void;
  /** Stops the read that runs, as when the screen loses the focus. */
  cancel(): void;
  /** Stops the read and drops its answer, so the next ask starts with no rows. */
  forget(): void;
  /** Gives the answer to the newest ask when it comes, or now when nothing runs. A newer ask, a cancel or a failure drops it. */
  whenAnswered(pick: (data: D) => void): void;
}

/**
 * One Host Read that a screen owns. The hook owns the timing: the debounce,
 * the ticket of the newest ask, the request in flight, and its cancel on a
 * newer ask, a cancel or an unmount. A screen that owns two reads calls it
 * two times, and each read has its own `isPending`.
 */
export function useHostRead<K extends string | number, D>(options: HostReadOptions<K, D>): HostReadHandle<K, D> {
  const [read, setRead] = useState<HostRead<K, D>>(unasked);
  const current = useRef(read);
  const latest = useRef(options);
  const present = useRef(true);
  const running = useRef(new Set<AbortController>());
  const waiting = useRef<(() => void) | null>(null);
  const timer = useRef<Timer | null>(null);
  const queued = useRef<((data: D) => void) | null>(null);

  useLayoutEffect(() => {
    latest.current = options;
  });

  const move = useCallback((next: HostRead<K, D>) => {
    if (next === current.current) return;
    current.current = next;
    if (present.current) setRead(next);
  }, []);

  const stop = useCallback(() => {
    systemClock.cancel(timer.current);
    waiting.current = null;
    for (const controller of running.current) controller.abort();
    running.current.clear();
  }, []);

  useEffect(() => {
    present.current = true;
    return () => {
      present.current = false;
      queued.current = null;
      stop();
    };
  }, [stop]);

  const run = useCallback((delay: number) => {
    if (latest.current.overlap) {
      systemClock.cancel(timer.current);
      waiting.current = null;
    } else stop();
    const { ticket, pending } = current.current;
    if (pending === null) return;
    const go = async () => {
      if (running.current.size >= 2) {
        waiting.current = go;
        return;
      }
      const controller = new AbortController();
      running.current.add(controller);
      // A reader that throws has a bug, and its read shows as failed.
      const end = await latest.current.read(pending.key, controller.signal).catch(readFailed);
      if (!running.current.delete(controller)) return;
      const nextSearch = waiting.current;
      waiting.current = null;
      nextSearch?.();
      const outcome = end.kind === 'answered'
        ? { ok: true as const, data: end.answer }
        : { ok: false as const, reason: end.reason, hostProblem: end.hostProblem };
      if (!present.current) return;
      const before = current.current;
      const next = outcome.ok
        ? answered(before, ticket, outcome.data)
        : failed(before, ticket, outcome.reason, outcome.hostProblem);
      // A newer ask or a cancel replaced this one.
      if (next === before) return;
      move(next);
      const pick = queued.current;
      queued.current = null;
      if (outcome.ok) pick?.(outcome.data);
      if (systemClock.now() - pending.since >= ANNOUNCE_AFTER_MS) {
        const words = outcome.ok ? latest.current.announce?.(outcome.data) : outcome.reason;
        if (words) AccessibilityInfo.announceForAccessibility(words);
      }
    };
    if (delay > 0) timer.current = systemClock.after(delay, () => void go());
    else void go();
  }, [move, stop]);

  const askKey = useCallback((key: K) => {
    queued.current = null;
    move(ask(current.current, key, systemClock.now()));
    run(latest.current.debounceMs?.(key) ?? 0);
  }, [move, run]);

  const retryKey = useCallback(() => {
    const next = retry(current.current, systemClock.now());
    if (next === null) return;
    move(next);
    run(0);
  }, [move, run]);

  const cancelRead = useCallback(() => {
    queued.current = null;
    stop();
    move(cancel(current.current));
  }, [move, stop]);

  const forgetRead = useCallback(() => {
    queued.current = null;
    stop();
    move(forget(current.current));
  }, [move, stop]);

  const whenAnswered = useCallback((pick: (data: D) => void) => {
    const now = current.current;
    if (now.pending !== null) {
      queued.current = pick;
      return;
    }
    if (now.error === null && now.answer !== null) pick(now.answer.data);
  }, []);

  return useMemo(() => ({
    isPending: isPending(read),
    data: read.answer?.data,
    dataKey: read.answer?.key,
    error: read.error,
    ask: askKey,
    retry: retryKey,
    cancel: cancelRead,
    forget: forgetRead,
    whenAnswered,
  }), [read, askKey, retryKey, cancelRead, forgetRead, whenAnswered]);
}
