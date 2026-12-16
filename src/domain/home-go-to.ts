/** What Home draws and moves the List Keys by: how many rows a group lists, and which one it highlights. */
export interface GroupRows {
  total: number;
  onShow: number;
}

/**
 * The group that has the List Keys: the one the keys moved to, while it still
 * has rows, or else the first group with rows, or else the first group, whose
 * Return waits for its answer. `order` is the Hosts' ids in the Settings order.
 */
export function activeGroup(order: readonly string[], groups: ReadonlyMap<string, GroupRows>, chosen: string | null): string | null {
  const listed = order.filter((hostId) => (groups.get(hostId)?.total ?? 0) > 0);
  if (chosen !== null && listed.includes(chosen)) return chosen;
  return listed[0] ?? order.find((hostId) => groups.has(hostId)) ?? null;
}

/**
 * Where a List Key goes from the highlighted row of group `from`: a row of the
 * same group, or the first row of the next group with rows, or the last row of
 * the one before it. It stays where it is at either end of the whole list.
 */
export function nextHighlight(
  order: readonly string[],
  groups: ReadonlyMap<string, GroupRows>,
  from: string,
  step: 1 | -1,
): { hostId: string; row: number } {
  const onShow = groups.get(from)?.onShow ?? 0;
  const total = groups.get(from)?.total ?? 0;
  const row = onShow + step;
  if (row >= 0 && row < total) return { hostId: from, row };
  const listed = order.filter((hostId) => (groups.get(hostId)?.total ?? 0) > 0);
  const neighbour = listed[listed.indexOf(from) + step];
  if (neighbour === undefined) return { hostId: from, row: onShow };
  return { hostId: neighbour, row: step === 1 ? 0 : groups.get(neighbour)!.total - 1 };
}
