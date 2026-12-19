/**
 * One row of Home's list, as the order wait sees it (ADR 0083): the key of the
 * Touch hold (`id` and `height`), the Host that orders it, and whether it is the
 * line's slot.
 */
export interface WaitRow {
  readonly id: string;
  readonly height: string;
  /** The Host whose order the row is in; null for a row that no Host orders (a title, the Bench row). */
  readonly host: string | null;
  /** The first row, which says what a Host is doing: it is no part of an order. */
  readonly line: boolean;
}

/** What to do with a change of the Hosts' order: show it, or keep it behind "N changes · Show". */
export type OrderVerdict =
  | { kind: 'apply' }
  /** `hosts` are the Hosts whose cards change their place, `count` is the number of those cards. */
  | { kind: 'wait'; hosts: readonly string[]; count: number };

const APPLY: OrderVerdict = { kind: 'apply' };
const keyOf = (row: WaitRow) => `${row.id}\u0000${row.height}`;

/**
 * Whether the order change from `shown` to `newest` may show now. It waits when
 * a row on screen would change its place: the rows from the first to the last
 * of `onScreen` must stay one run, under rows of the same heights (rows above
 * them may be reordered, but not added, dropped or resized). Rows that change
 * only below the window apply. A row at or above the last one on screen whose
 * height changes is a change of a card too. A change that no Host's card makes
 * (a title) is not an order change: the Touch hold's own rules hold it. The
 * line's slot is no part of an order: it is left out of both sides.
 */
export function orderWait(shown: readonly WaitRow[], newest: readonly WaitRow[], onScreen: ReadonlySet<string>): OrderVerdict {
  const before = shown.filter((row) => !row.line);
  const after = newest.filter((row) => !row.line);
  const seen = before.flatMap((row, at) => (onScreen.has(row.id) ? [at] : []));
  if (seen.length === 0) return APPLY;
  const first = seen[0]!;
  const last = seen[seen.length - 1]!;
  const cards = [...changedCards(before, after), ...resizedCards(before, after, last)];
  const changed = [...new Map(cards.map((row) => [row.id, row])).values()];
  if (changed.length === 0) return APPLY;

  const window = before.slice(first, last + 1).map(keyOf);
  const start = after.findIndex((row) => keyOf(row) === window[0]);
  const stays = start >= 0 && window.every((key, at) => after[start + at] !== undefined && keyOf(after[start + at]!) === key);
  if (stays && sameHeights(before.slice(0, first), after.slice(0, start))) return APPLY;

  const hosts = [...new Set(changed.map((row) => row.host!))];
  return { kind: 'wait', hosts, count: changed.length };
}

/** The cards at or above place `last` of `before` whose height changed: they move the rows under them. */
function resizedCards(before: readonly WaitRow[], after: readonly WaitRow[], last: number): WaitRow[] {
  const heights = new Map(after.map((row) => [row.id, row.height]));
  return before.filter((row, at) => at <= last && row.host !== null && heights.has(row.id) && heights.get(row.id) !== row.height);
}

/** Rows above a window keep the place of the window when they have the same heights, whatever their order. */
function sameHeights(a: readonly WaitRow[], b: readonly WaitRow[]): boolean {
  if (a.length !== b.length) return false;
  const count = new Map<string, number>();
  for (const row of a) count.set(row.height, (count.get(row.height) ?? 0) + 1);
  for (const row of b) count.set(row.height, (count.get(row.height) ?? 0) - 1);
  return [...count.values()].every((n) => n === 0);
}

/**
 * The cards (rows that a Host orders) that a change drops, adds or puts in
 * another place. A card that moves is one change, not one for each card that it
 * passes: the cards that keep their relative order (the longest run) do not
 * count. A card that passes a row that no Host orders is changed too.
 */
function changedCards(before: readonly WaitRow[], after: readonly WaitRow[]): WaitRow[] {
  const was = new Map(before.map((row, at) => [row.id, at]));
  const is = new Set(after.map((row) => row.id));
  const common = after.filter((row) => was.has(row.id));
  const kept = new Set(longestRun(common.map((row) => was.get(row.id)!)).map((at) => common[at]!.id));
  const changed = [
    ...after.filter((row) => !was.has(row.id) || !kept.has(row.id)),
    ...before.filter((row) => !is.has(row.id)),
    ...crossedCards(before, after),
  ];
  return changed.filter((row) => row.host !== null);
}

/**
 * The cards that a row no Host orders (a title, the Bench row) passes: a card
 * that was above such a row and is under it now, or the other way. The row
 * itself is no card, so the card is the change, whichever of the two the
 * longest run keeps.
 */
function crossedCards(before: readonly WaitRow[], after: readonly WaitRow[]): WaitRow[] {
  const was = new Map(before.map((row, at) => [row.id, at]));
  const at = new Map(after.map((row, place) => [row.id, place]));
  const fixed = before.filter((row) => row.host === null && at.has(row.id));
  const cards = after.filter((row) => row.host !== null && was.has(row.id));
  return cards.filter((card) =>
    fixed.some((mark) => (was.get(card.id)! < was.get(mark.id)!) !== (at.get(card.id)! < at.get(mark.id)!)),
  );
}

/** The indices of the longest strictly rising run of `values`. */
function longestRun(values: readonly number[]): number[] {
  const length: number[] = [];
  const from: number[] = [];
  let best = -1;
  values.forEach((value, at) => {
    length[at] = 1;
    from[at] = -1;
    for (let earlier = 0; earlier < at; earlier += 1) {
      if (values[earlier]! < value && length[earlier]! + 1 > length[at]!) {
        length[at] = length[earlier]! + 1;
        from[at] = earlier;
      }
    }
    if (best < 0 || length[at]! > length[best]!) best = at;
  });
  const run: number[] = [];
  for (let at = best; at >= 0; at = from[at]!) run.unshift(at);
  return run;
}

/** The words of the pill before its Show: "Studio Mac, Dev Host · 3 changes". */
export function waitingText(names: readonly string[], count: number): string {
  return `${names.join(', ')} · ${count} ${count === 1 ? 'change' : 'changes'}`;
}
