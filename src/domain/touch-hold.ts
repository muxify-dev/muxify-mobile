import type { Clock, Timer } from '@/lib/clock';
import { orderWait, type WaitRow } from '@/domain/order-wait';
import type { ViewportProbe } from '@/domain/viewport-probe';

/** How long a change that moves rows waits, from the last change that moved rows, before it shows (ADR 0081). */
export const SETTLE_MS = 500;
/** The longest a pending move waits, from its first arrival, when no finger is down: a Host that keeps moving rows still shows its order. */
export const CAP_MS = 2000;
/** How long after the answer to a write of the user the Host's next Listing still counts as the write's result and shows at once: the answer can come before the push that carries it. */
export const OWN_PUSH_MS = 3000;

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
  /** The list was scrolled by the app (Go Home, Go to): the rows on screen are asked again, as after a touch. */
  scrolled(): void;
  /** What the scope's rows draw: the newest rows in the order that is on screen. It is `newest` before the first report of the scope. It keeps its identity until what is drawn changes, so it is a store snapshot. */
  view(hostId: string, scope: string, newest: readonly T[]): readonly T[];
  subscribe(listener: () => void): () => void;
  /** Drops the timer, for a screen that goes away. */
  stop(): void;
  /** The probe that finds the rows on screen, for the list that draws them. */
  readonly viewport: ViewportProbe | undefined;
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

/**
 * What the order wait needs (ADR 0083): of each row, the Host that orders it
 * and whether it is the line's slot; and how to find the rows on screen.
 */
export interface OrderRules<T> {
  describe: (row: T) => { host: string | null; line: boolean };
  viewport: ViewportProbe;
}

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
 * - With `rules`, a change that moves a row on screen and changes the order
 *   of a Host's cards does not apply by itself (`orderWait`): it waits until
 *   `show`, until Home is left, or until the rows that it moved are no longer
 *   on screen. The line's slot is not part of that change: while changes wait,
 *   a line that comes or goes shows at once.
 *
 * `say` gets one line when a move starts to wait and one when it shows.
 */
export function rowHold<T extends HeldRow>(
  clock: Clock,
  refresh: (shown: T, newest: T) => T,
  say: (text: string) => void = () => {},
  rules?: OrderRules<T>,
): RowHold<T> {
  let hosts: readonly string[] = [];
  const entries = new Map<string, Entry<T>>();
  let down = false;
  let moveAt = Number.NEGATIVE_INFINITY;
  let pendingSince: number | null = null;
  let timer: Timer | null = null;
  let waiting: Waiting | null = null;
  let away = false;
  /** Until when a Listing that arrives is the result of the user's own write. */
  let ownUntil = Number.NEGATIVE_INFINITY;
  /** The rows on screen that the last probe found, the change it was made for, and whether one runs. */
  let onScreen: ReadonlySet<string> | null = null;
  let probedFor: string | null = null;
  let probing = false;
  let starting = false;
  /** Goes up when a touch or a slide ends: the user may have scrolled, so the rows on screen are asked again. */
  let epoch = 0;
  const listeners = new Set<() => void>();

  const changed = () => {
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
  /**
   * The line's slot shows its newest at once while order changes wait: a line
   * that comes or goes shifts the rows by itself, and it is no change that
   * Show applies (ADR 0083).
   */
  const adoptLines = () => {
    if (rules === undefined) return;
    for (const entry of entries.values()) {
      const lines = (rows: readonly T[]) => rows.filter((row) => rules.describe(row).line);
      const now = lines(entry.newest);
      if (keysOf(now).join() === keysOf(lines(entry.shown)).join()) continue;
      entry.shown = [...now, ...entry.shown.filter((row) => !rules.describe(row).line)];
      entry.drawn = holdOrder(entry.shown, entry.newest, refresh);
      changed();
    }
  };
  const wordsOf = (next: Waiting) => `${next.count} change${next.count === 1 ? '' : 's'} of ${next.hosts.join(', ')}`;
  /**
   * Whether the change that is pending must wait for Show: a Waiting, null when
   * it may show, or 'asking' while the rows on screen are not known yet. The
   * rows on screen are asked only for a change that could wait, once for each
   * change and each touch that ends.
   */
  const orderWaits = (): Waiting | null | 'asking' => {
    if (rules === undefined) return null;
    const rowsOf = (pick: (entry: Entry<T>) => readonly T[]): WaitRow[] =>
      hosts.flatMap((id) => {
        const entry = entries.get(id);
        return entry === undefined ? [] : pick(entry).map((row) => ({ id: row.id, height: row.height, ...rules.describe(row) }));
      });
    const before = rowsOf((entry) => entry.shown);
    const after = rowsOf((entry) => entry.newest);
    if (orderWait(before, after, new Set(before.map((row) => row.id))).kind === 'apply') return null;
    const change = `${epoch}\n${shownKeys().join('\n')}\n--\n${newestKeys().join('\n')}`;
    if (probedFor !== change) {
      if (!probing) {
        probing = true;
        starting = true;
        const askedAt = clock.now();
        rules.viewport.probe((ids) => {
          probing = false;
          say(`Touch hold: ${ids === null ? 'no row said where it is' : `${ids.size} rows are on screen`} (${clock.now() - askedAt} ms)`);
          onScreen = ids;
          probedFor = change;
          // An answer that comes at once is read by the call that asked.
          if (!starting) settle();
        });
        starting = false;
      }
      if (probedFor !== change) return 'asking';
    }
    const verdict = orderWait(before, after, onScreen ?? new Set());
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
    if (waits !== null && waits !== 'asking') {
      adoptLines();
      if (waiting === null || waiting.count !== waits.count || waiting.hosts.join() !== waits.hosts.join()) {
        say(`Touch hold: ${wordsOf(waits)} wait behind Show`);
        waiting = waits;
        changed();
      }
      return;
    }
    if (waits === null && waiting !== null) {
      waiting = null;
      changed();
    }
    // While the rows on screen are asked, the settle runs as before, but a change that could wait is not shown before the answer.
    const wait = Math.min(moveAt + SETTLE_MS, pendingSince + CAP_MS) - now;
    if (wait > 0) {
      timer = clock.after(wait, () => {
        timer = null;
        settle();
      });
    } else if (waits === null) adoptAll(now - moveAt < SETTLE_MS && now - pendingSince >= CAP_MS ? 'cap' : 'settled');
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
      if (away || ((arrival === 'own' || clock.now() < ownUntil) && !down)) adoptEntry(entry);
      else entry.drawn = holdOrder(entry.shown, rows, refresh);
      if (arrival === 'host' && movesRows(before, newestKeys())) moveAt = clock.now();
      changed();
      settle();
    },
    adopt(hostId) {
      const entry = entries.get(hostId);
      if (down || entry === undefined) return;
      // The answer can come before the push that carries the write's result: that push shows at once too.
      ownUntil = clock.now() + OWN_PUSH_MS;
      if (entry.shown === entry.newest) return;
      if (movesRows(keysOf(entry.shown), keysOf(entry.newest))) say(`Touch hold: a write of the user to ${hostId} was answered, its rows show at once`);
      adoptEntry(entry);
      changed();
      settle();
    },
    touching(now) {
      if (down === now) return;
      down = now;
      if (!now) epoch += 1;
      settle();
    },
    scrolled() {
      epoch += 1;
      settle();
    },
    view(hostId, scope, newest) {
      const entry = entries.get(hostId);
      return entry?.scope === scope ? entry.drawn : newest;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      clock.cancel(timer);
      timer = null;
    },
    viewport: rules?.viewport,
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
