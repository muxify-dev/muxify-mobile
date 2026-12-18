import type { Clock, Timer } from '@/lib/clock';
import { orderWait, type WaitRow } from '@/domain/order-wait';

/** How long a change that moves rows waits, from the last change that moved rows, before it shows (ADR 0081). */
export const SETTLE_MS = 500;
/** The longest a pending move waits, from its first arrival, when no finger is down: a Host that keeps moving rows still shows its order. */
export const CAP_MS = 2000;

/**
 * One thing in Home's list, as the hold sees it: an `id` for its place, and a
 * `height` that changes when the thing grows or shrinks (a line that comes or
 * goes), so a change of height counts as a move.
 */
export interface HeldRow {
  readonly id: string;
  readonly height: string;
}

const keyOf = (row: HeldRow) => `${row.id}\u0000${row.height}`;
const keysOf = (rows: readonly HeldRow[]) => rows.map(keyOf);

/**
 * Whether going from the keys `from` to the keys `to` moves a row on screen: a
 * row of `from` dropped, or one that has another place in `to`. Rows added
 * after the last one, and rows where there were none, move nothing, and the
 * same keys in the same order change in place (a mark, a name, a status).
 */
export function movesRows(from: readonly string[], to: readonly string[]): boolean {
  return from.some((key, at) => to[at] !== key);
}

/**
 * What a Host's rows draw while the hold keeps their order: the sequence that
 * is on screen (`shown`), each row with the content of the newest value
 * (`refresh`). A row that the newest value dropped stays as `shown` has it,
 * and a row that is new waits. With no hold, or the same sequence, it is
 * `newest` itself.
 */
export function holdOrder<T extends HeldRow>(shown: readonly T[] | undefined, newest: readonly T[], refresh: (shown: T, newest: T) => T): readonly T[] {
  if (shown === undefined) return newest;
  const same = shown.length === newest.length && shown.every((row, at) => keyOf(row) === keyOf(newest[at]!));
  if (same) return newest;
  const byKey = new Map(newest.map((row) => [keyOf(row), row]));
  return shown.map((row) => {
    const latest = byKey.get(keyOf(row));
    return latest === undefined ? row : refresh(row, latest);
  });
}

export type Arrival =
  /** The Host's newest value: its order is held. */
  | 'host'
  /** The user's own action (a collapse, an opened row, a move): it shows at once when no finger is down, and waits for the lift like a Host's move when one is. */
  | 'own';

export interface RowHold<T extends HeldRow> {
  /** The Hosts in the order Home draws them. The hold judges moves over all their rows as one sequence, and forgets a Host that is not in it. */
  order(hostIds: readonly string[]): void;
  /**
   * A section's newest rows, for the view of Home they belong to (`scope`). A
   * report for a scope that is new for this Host shows at once: it is a view
   * that has just begun. Two sections that draw one scope (the two slots of a
   * view switch) share the entry, so the one that takes over keeps the order
   * that the finger holds.
   */
  report(hostId: string, scope: string, rows: readonly T[], arrival: Arrival): void;
  /** The user's own write to this Host was answered as done: its newest rows show at once when no finger is down, and at the lift when one is. */
  adopt(hostId: string): void;
  /** A finger is on the list, or a scroll that it started still runs. */
  touching(down: boolean): void;
  /** What the scope's rows draw: the newest rows in the order that is on screen. It is `newest` before the first report of the scope. */
  view(hostId: string, scope: string, newest: readonly T[]): readonly T[];
  /** Changes whenever what a section draws changes. */
  version(): number;
  subscribe(listener: () => void): () => void;
  /** Drops the timer, for a screen that goes away. */
  stop(): void;
  /** The row `id` is drawn on screen, or no longer is. The order wait judges a change by these rows (ADR 0083). */
  seen(id: string, onScreen: boolean): void;
  /** The order changes that wait behind "N changes · Show", or null. Its identity changes only when its hosts or its count do. */
  waiting(): Waiting | null;
  /** Show: the waiting changes apply. */
  show(): void;
  /** Home is not on screen (another screen, the background): changes apply at once, and the waiting ones apply now. */
  away(away: boolean): void;
  /** The view of Home that `scope` names is left: its rows are forgotten, so a return draws the newest ones, and its waiting changes are gone. */
  leave(scope: string): void;
}

/** The Hosts whose cards change their place on screen, and how many cards: what the line says. */
export interface Waiting {
  readonly hosts: readonly string[];
  readonly count: number;
}

/** What the order wait needs to know of a row: the Host that orders it, and whether it is the line's slot. */
export type DescribeRow<T> = (row: T) => { host: string | null; line: boolean };

interface Entry<T> {
  scope: string;
  newest: readonly T[];
  shown: readonly T[];
  /** What the section draws: `shown` in order, with the content of `newest`. Made once for each change of either. */
  drawn: readonly T[];
}

/**
 * Keeps the rows of Home from moving under the user's finger, as one hold over
 * every Host's rows in display order (ADR 0081). It holds the order only: the
 * content of each row is the newest value's at once, a mark too.
 *
 * - With no finger down, a change that moves no row (judged over the whole
 *   sequence, so rows that a Host adds above another Host's rows count)
 *   shows at once.
 * - A change that moves a row waits until SETTLE_MS after the last change that
 *   moved rows, and at most CAP_MS after the first one that still waits.
 * - While a finger is down, the order does not change. When it lifts, the
 *   newest order shows, once the settle time is over.
 *
 * - With `describe`, a change that moves a row on screen and changes the order
 *   of a Host's cards does not apply by itself (`orderWait`): it waits until
 *   `show`, until Home is left, or until the rows that it moved are no longer
 *   on screen.
 *
 * `say` gets one line when a move starts to wait and one when it shows.
 */
export function rowHold<T extends HeldRow>(
  clock: Clock,
  refresh: (shown: T, newest: T) => T,
  say: (text: string) => void = () => {},
  describe?: DescribeRow<T>,
): RowHold<T> {
  let hosts: readonly string[] = [];
  const entries = new Map<string, Entry<T>>();
  let down = false;
  let moveAt = Number.NEGATIVE_INFINITY;
  let pendingSince: number | null = null;
  let timer: Timer | null = null;
  let counter = 0;
  let waiting: Waiting | null = null;
  let away = false;
  const onScreen = new Set<string>();
  const listeners = new Set<() => void>();

  const changed = () => {
    counter += 1;
    for (const listener of [...listeners]) listener();
  };
  const sequence = (pick: (entry: Entry<T>) => readonly T[]) =>
    hosts.flatMap((id) => {
      const entry = entries.get(id);
      return entry === undefined ? [] : keysOf(pick(entry));
    });
  const shownKeys = () => sequence((entry) => entry.shown);
  const newestKeys = () => sequence((entry) => entry.newest);
  const adoptEntry = (entry: Entry<T>) => {
    entry.shown = entry.newest;
    entry.drawn = entry.newest;
  };
  const adoptAll = (why: string) => {
    for (const entry of entries.values()) adoptEntry(entry);
    if (pendingSince !== null) say(`Touch hold: the move shows after ${clock.now() - pendingSince} ms (${why})`);
    pendingSince = null;
    waiting = null;
    changed();
  };
  const wordsOf = (next: Waiting) => `${next.count} change${next.count === 1 ? '' : 's'} of ${next.hosts.join(', ')}`;
  /** Whether the order change that is pending must wait for Show. */
  const orderWaits = (): Waiting | null => {
    if (describe === undefined) return null;
    const rowsOf = (pick: (entry: Entry<T>) => readonly T[]): WaitRow[] =>
      hosts.flatMap((id) => {
        const entry = entries.get(id);
        return entry === undefined ? [] : pick(entry).map((row) => ({ id: row.id, height: row.height, ...describe(row) }));
      });
    const verdict = orderWait(rowsOf((entry) => entry.shown), rowsOf((entry) => entry.newest), onScreen);
    return verdict.kind === 'wait' ? { hosts: verdict.hosts, count: verdict.count } : null;
  };

  const settle = () => {
    clock.cancel(timer);
    timer = null;
    const shown = shownKeys();
    const newest = newestKeys();
    if (!movesRows(shown, newest)) {
      if (waiting !== null) {
        waiting = null;
        changed();
      }
      if (pendingSince !== null) say(`Touch hold: the move is gone, the rows are as they were (${clock.now() - pendingSince} ms)`);
      pendingSince = null;
      // Rows only added after the last one wait for a finger, but not for time.
      if (!down && shown.length !== newest.length) adoptAll('rows added at the end');
      return;
    }
    if (away) {
      adoptAll('Home is not on screen');
      return;
    }
    const now = clock.now();
    if (pendingSince === null) {
      pendingSince = now;
      say(`Touch hold: a move of rows waits (${down ? 'a finger is down' : `${SETTLE_MS} ms settle`})`);
    }
    if (down) return;
    const waits = orderWaits();
    if (waits !== null) {
      if (waiting === null || waiting.count !== waits.count || waiting.hosts.join() !== waits.hosts.join()) {
        say(`Touch hold: ${wordsOf(waits)} wait behind Show`);
        waiting = waits;
        changed();
      }
      return;
    }
    if (waiting !== null) {
      waiting = null;
      changed();
    }
    const wait = Math.min(moveAt + SETTLE_MS, pendingSince + CAP_MS) - now;
    if (wait <= 0) adoptAll(now - moveAt < SETTLE_MS && now - pendingSince >= CAP_MS ? 'cap' : 'settled');
    else timer = clock.after(wait, () => {
      timer = null;
      settle();
    });
  };

  return {
    order(next) {
      if (next.length === hosts.length && next.every((id, at) => id === hosts[at])) return;
      hosts = [...next];
      for (const id of [...entries.keys()]) if (!hosts.includes(id)) entries.delete(id);
      settle();
    },
    report(hostId, scope, rows, arrival) {
      const entry = entries.get(hostId);
      if (entry === undefined || entry.scope !== scope) {
        entries.set(hostId, { scope, newest: rows, shown: rows, drawn: rows });
        settle();
        return;
      }
      if (entry.newest === rows) return;
      const before = newestKeys();
      entry.newest = rows;
      if (away || (arrival === 'own' && !down)) adoptEntry(entry);
      else entry.drawn = holdOrder(entry.shown, rows, refresh);
      if (arrival === 'host' && movesRows(before, newestKeys())) moveAt = clock.now();
      changed();
      settle();
    },
    adopt(hostId) {
      const entry = entries.get(hostId);
      if (down || entry === undefined || entry.shown === entry.newest) return;
      if (movesRows(keysOf(entry.shown), keysOf(entry.newest))) say(`Touch hold: a write of the user to ${hostId} was answered, its rows show at once`);
      adoptEntry(entry);
      changed();
      settle();
    },
    touching(now) {
      if (down === now) return;
      down = now;
      settle();
    },
    view(hostId, scope, newest) {
      const entry = entries.get(hostId);
      return entry?.scope === scope ? entry.drawn : newest;
    },
    version: () => counter,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      clock.cancel(timer);
      timer = null;
    },
    seen(id, on) {
      if (on === onScreen.has(id)) return;
      if (on) onScreen.add(id);
      else onScreen.delete(id);
      // Only a change that waits depends on what is on screen.
      if (waiting !== null || pendingSince !== null) settle();
    },
    waiting: () => waiting,
    show() {
      if (waiting === null) return;
      adoptAll('Show');
    },
    away(now) {
      if (away === now) return;
      away = now;
      if (away) settle();
    },
    leave(scope) {
      let left = false;
      for (const [id, entry] of [...entries]) {
        if (entry.scope !== scope) continue;
        entries.delete(id);
        left = true;
      }
      if (!left) return;
      if (waiting !== null) say('Touch hold: the view was left, the waiting changes are gone');
      waiting = null;
      pendingSince = null;
      changed();
      settle();
    },
  };
}
