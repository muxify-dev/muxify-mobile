import type { Clock, Timer } from '@/lib/clock';

/** A row's place in the window: from the top of the screen, in points. */
export interface Frame {
  readonly y: number;
  readonly height: number;
}

/** How long the frames of the rows may stay quiet before every row has answered. */
export const QUIET_MS = 80;
/** The longest a probe waits for a first frame: a list that draws no row has none on screen. */
export const LIMIT_MS = 1500;

/**
 * Which rows of Home's list are on screen, asked when it matters (ADR 0083).
 * The lazy list draws every row it has, so a row's own appear event says
 * nothing of the screen, and a frame for each row that follows each scroll
 * would cost a bridge event per row per frame. So the rows send their frames
 * only while a probe runs: the list puts the frame modifier on its rows
 * (`probing()`), each row answers once with where it is, and the probe ends
 * when no frame has come for QUIET_MS.
 */
export interface ViewportProbe {
  /** Starts a probe. `done` gets the ids of the rows that touch the scroll view's frame, or null when nothing is known: no frame of the scroll view yet (at once), or no row answered. */
  probe(done: (onScreen: ReadonlySet<string> | null) => void): void;
  /** A row's frame, in the window's coordinates. Ignored when no probe runs. */
  frame(id: string, frame: Frame): void;
  /** The scroll view's own frame, in the same coordinates. It changes with the layout, not with a scroll. True when it is another frame than the last one. */
  container(frame: Frame): boolean;
  /** Drops a probe in flight: no timer stays and `done` is never called. */
  cancel(): void;
  /** Whether the rows must send their frames now. */
  probing(): boolean;
  subscribe(listener: () => void): () => void;
}

export function viewportProbe(clock: Clock): ViewportProbe {
  let container: Frame | null = null;
  let done: ((onScreen: ReadonlySet<string> | null) => void) | null = null;
  const frames = new Map<string, Frame>();
  let quiet: Timer | null = null;
  let limit: Timer | null = null;
  /** True while `done`'s callback of a finished probe runs: a probe asked there starts a tick later. */
  let answering = false;
  let deferred: Timer | null = null;
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };

  const finish = () => {
    clock.cancel(quiet);
    clock.cancel(limit);
    quiet = null;
    limit = null;
    const answer = done;
    done = null;
    const seen = container === null || frames.size === 0 ? null : new Set(
      [...frames].flatMap(([id, { y, height }]) => (y < container!.y + container!.height && y + height > container!.y ? [id] : [])),
    );
    frames.clear();
    tell();
    answering = true;
    try {
      answer?.(seen);
    } finally {
      answering = false;
    }
  };

  const begin = (next: (onScreen: ReadonlySet<string> | null) => void) => {
    done = next;
    frames.clear();
    limit = clock.after(LIMIT_MS, finish);
    tell();
  };

  return {
    probe(next) {
      if (done !== null || deferred !== null) return;
      if (container === null) {
        next(null);
        return;
      }
      // The rows send a frame when they get the modifier. A probe that starts in the same tick as the end of the last one
      // leaves them with it, and they say nothing: it waits a tick, for the rows to drop it.
      if (answering) {
        deferred = clock.after(0, () => {
          deferred = null;
          begin(next);
        });
        return;
      }
      begin(next);
    },
    frame(id, frame) {
      if (done === null) return;
      frames.set(id, frame);
      clock.cancel(quiet);
      quiet = clock.after(QUIET_MS, finish);
    },
    container(frame) {
      const changed = container?.y !== frame.y || container.height !== frame.height;
      container = frame;
      return changed;
    },
    cancel() {
      clock.cancel(quiet);
      clock.cancel(limit);
      clock.cancel(deferred);
      quiet = null;
      limit = null;
      deferred = null;
      frames.clear();
      const was = done !== null;
      done = null;
      if (was) tell();
    },
    probing: () => done !== null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
