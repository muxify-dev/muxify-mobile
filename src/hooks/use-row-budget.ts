import { useCallback, useEffect, useState } from 'react';

/**
 * The rows one render may mount. A row costs the main thread about 9 ms in
 * Expo UI, so two rows a frame leave it free for the keys and the animation.
 */
export const ROWS_PER_FRAME = 2;

/** More rows than a phone or an iPad shows at once. */
export const SCREENFUL = 16;

export interface RowBudget {
  /** How many rows the list mounts now. */
  budget: number;
  /** Raises the budget by one screenful, as the row at the end of the list appears. */
  more(): void;
  /** The budget mounts every row it may now: no frame raises it until `more` does, or rows come. */
  full: boolean;
}

/**
 * How many of a list's `total` rows to mount, so that no render mounts more
 * than a few (ADR 0041). The budget grows by `ROWS_PER_FRAME` in each
 * animation frame up to one screenful, and by a screenful each time `more`
 * is called. While `running` is false, the budget is 0 and starts again from
 * 0: a pushed screen waits until its push ends, and Go to while it is closed.
 * `floor` is the rows the list shows now and must keep: rows that come or
 * open in front of them raise it, and the budget never mounts fewer.
 */
export function useRowBudget(total: number, running = true, floor = 0): RowBudget {
  const [target, setTarget] = useState(SCREENFUL);
  const [budget, setBudget] = useState(0);
  const goal = Math.min(target, total);
  // A stop starts the budget again from 0, in the render that stops it.
  const [ranBefore, setRanBefore] = useState(running);
  if (ranBefore !== running) {
    setRanBefore(running);
    if (!running) {
      setBudget(0);
      setTarget(SCREENFUL);
    }
  }
  // The frames and the next screenful go on from the rows the list keeps.
  if (running && floor > budget) setBudget(floor);
  if (running && floor > target) setTarget(floor);
  useEffect(() => {
    if (!running || budget >= goal) return;
    const frame = requestAnimationFrame(() => setBudget((now) => Math.min(now + ROWS_PER_FRAME, goal)));
    return () => cancelAnimationFrame(frame);
  }, [running, budget, goal]);
  const more = useCallback(() => setTarget((now) => now + SCREENFUL), []);
  const mounted = running ? Math.min(Math.max(budget, floor), total) : 0;
  return { budget: mounted, more, full: running && mounted >= goal };
}

/** The sections cut to their first `limit` rows in all, in order. A section past the limit goes. */
export function limitRows<S extends { rows: readonly unknown[] }>(sections: readonly S[], limit: number): S[] {
  const kept: S[] = [];
  let left = limit;
  for (const section of sections) {
    if (left <= 0) break;
    kept.push(section.rows.length <= left ? section : { ...section, rows: section.rows.slice(0, left) });
    left -= section.rows.length;
  }
  return kept;
}
