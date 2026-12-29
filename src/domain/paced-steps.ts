import type { Clock, Timer } from '@/lib/clock';

/** How long a step stays on screen before a newer one may replace it. */
export const MIN_STEP_MS = 1000;
/** The soonest the end shows after the start, so a quick answer still reads as work done. */
export const MIN_TRY_MS = 1000;

/** What the screen shows of a try: its step, or that it is over. */
export type PacedShown<S, R> = { kind: 'trying'; step: S } | { kind: 'done'; result: R };

/** The events of one try, which the screen's `show` hears at a readable pace. */
export interface PacedSteps<S, R> {
  /** Begins a try and shows `first` at once, as a placeholder that the first `step` replaces at once. A second `start` before the end returns false. */
  start(first: S): boolean;
  /** The try has reached `step`. It shows when the shown step has had its time; a step that a newer one overtakes never shows. */
  step(step: S): void;
  /** The try is over: `done` shows at once, with `result`, but not before MIN_TRY_MS from `start`. */
  end(result: R): void;
  /** Drops the try without showing anything, for a screen that goes away. */
  stop(): void;
}

type State<S, R> =
  | { kind: 'idle' }
  | {
      kind: 'running';
      startedAt: number;
      shown: { step: S; since: number; provisional: boolean };
      /** The newest step that came while the shown one had its time to run. */
      pending: S | null;
      ending: { result: R } | null;
      /** Fires when the shown step has had its time, or the end is due. */
      timer: Timer | null;
    };

/**
 * One try's steps, slowed to the pace a person reads: a shown step stays at
 * least MIN_STEP_MS, then the newest step waiting shows at once; the end shows
 * at once, but not before MIN_TRY_MS from the start. A line that changes less
 * often than the work does is a line that does not blink.
 */
export function pacedSteps<S, R>(clock: Clock, show: (shown: PacedShown<S, R>) => void): PacedSteps<S, R> {
  let state: State<S, R> = { kind: 'idle' };

  const finish = (result: R) => {
    state = { kind: 'idle' };
    show({ kind: 'done', result });
  };

  /** Arms the timer for the next thing that is due: the end first, else the pending step. */
  const arm = (running: Extract<State<S, R>, { kind: 'running' }>) => {
    clock.cancel(running.timer);
    running.timer = null;
    const due = running.ending !== null
      ? running.startedAt + MIN_TRY_MS
      : running.pending === null ? null : running.shown.since + MIN_STEP_MS;
    if (due === null) return;
    const wait = due - clock.now();
    if (wait <= 0 && running.ending !== null) {
      finish(running.ending.result);
      return;
    }
    running.timer = clock.after(Math.max(0, wait), () => {
      running.timer = null;
      if (running.ending !== null) finish(running.ending.result);
      else flush(running);
    });
  };

  const flush = (running: Extract<State<S, R>, { kind: 'running' }>) => {
    if (running.pending === null) return;
    running.shown = { step: running.pending, since: clock.now(), provisional: false };
    running.pending = null;
    show({ kind: 'trying', step: running.shown.step });
  };

  return {
    start(first) {
      if (state.kind === 'running') return false;
      state = { kind: 'running', startedAt: clock.now(), shown: { step: first, since: clock.now(), provisional: true }, pending: null, ending: null, timer: null };
      show({ kind: 'trying', step: first });
      return true;
    },
    step(step) {
      if (state.kind !== 'running' || state.ending !== null) return;
      const running = state;
      if (running.shown.provisional) {
        // The first word of the work is the truth that the placeholder stood for.
        if (running.shown.step !== step) {
          running.shown = { step, since: clock.now(), provisional: false };
          show({ kind: 'trying', step });
        } else running.shown.provisional = false;
        return;
      }
      if (running.shown.step === step) {
        running.pending = null;
        return;
      }
      running.pending = step;
      if (clock.now() - running.shown.since >= MIN_STEP_MS) flush(running);
      else if (running.timer === null) arm(running);
    },
    end(result) {
      if (state.kind !== 'running' || state.ending !== null) return;
      state.ending = { result };
      arm(state);
    },
    stop() {
      if (state.kind === 'running') clock.cancel(state.timer);
      state = { kind: 'idle' };
    },
  };
}
