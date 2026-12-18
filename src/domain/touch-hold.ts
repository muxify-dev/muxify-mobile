import type { Clock, Timer } from '@/lib/clock';

/** How long a change that moves rows waits before it shows (ADR 0078). */
export const SETTLE_MS = 500;

/**
 * Whether going from the rows `from` to the rows `to` moves a row on screen: a
 * row of `from` dropped, or one that has another place in `to`. Rows added
 * after the last one, and rows where there were none, move nothing, and the
 * same ids in the same order change in place (a mark, a name, a status).
 */
export function movesRows(from: readonly string[], to: readonly string[]): boolean {
  return from.some((id, at) => to[at] !== id);
}

/** Whether showing `latest` where `shown` is on screen moves a row. */
export type Moves<T> = (shown: T, latest: T) => boolean;

export interface TouchHold<T> {
  /** A value from the Host. It shows at once, or waits for the finger and the settle time. */
  offer(value: T, moves: Moves<T>): void;
  /** A value that the user's own action made: it shows at once, a finger or not. */
  offerOwn(value: T): void;
  /** A finger is on the list, or a scroll that it started still runs. */
  touching(down: boolean): void;
  /** Drops the timer, for a screen that goes away. */
  stop(): void;
}

/**
 * Keeps the rows of a list from moving under the user's finger. The values
 * that the Host sends go in with `offer`; `show` hears the one to draw.
 *
 * - With no finger down, a change that moves no row shows at once.
 * - A change that moves a row shows after SETTLE_MS from its arrival, so a
 *   touch that begins in that time finds the rows as they were.
 * - While a finger is down, nothing shows. When it lifts, the newest value
 *   shows, and the ones that it overtook never do.
 * - A change that arrives again restarts the wait of a moving change: the rows
 *   move once the Host has gone quiet for SETTLE_MS.
 *
 * The first value shows at once, and a change that the user's own action made
 * (`offerOwn`) shows at once whatever the finger does.
 */
export function touchHold<T>(
  clock: Clock,
  first: T,
  show: (value: T) => void,
  /** Whether two values are one change: a value that comes again unchanged is not offered again. */
  same: (a: T, b: T) => boolean,
): TouchHold<T> {
  let shown = first;
  let latest = first;
  let moves: Moves<T> | null = null;
  let arrived = clock.now();
  let down = false;
  let timer: Timer | null = null;

  const cancel = () => {
    clock.cancel(timer);
    timer = null;
  };
  const unchanged = () => same(shown, latest);
  const apply = () => {
    cancel();
    if (unchanged()) return;
    shown = latest;
    show(latest);
  };
  /** Shows what may show now, and starts the timer for what must wait for time alone. */
  const settle = () => {
    cancel();
    if (unchanged() || down || moves === null) return;
    if (!moves(shown, latest)) {
      apply();
      return;
    }
    const wait = arrived + SETTLE_MS - clock.now();
    if (wait <= 0) apply();
    else timer = clock.after(wait, () => {
      timer = null;
      settle();
    });
  };

  return {
    offer(value, next) {
      moves = next;
      if (same(latest, value)) return;
      latest = value;
      arrived = clock.now();
      settle();
    },
    offerOwn(value) {
      latest = value;
      apply();
    },
    touching(now) {
      down = now;
      settle();
    },
    stop: cancel,
  };
}
