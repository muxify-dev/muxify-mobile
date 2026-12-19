/**
 * What the phone shows of one Host's Listing, for the refresh rule of ADR 0083:
 * `cached` rows are an earlier Listing that the Host has not answered again,
 * `listed` says its Listing is the newest, and `lineShown` says the strip
 * names this Host as not live.
 */
export interface RefreshInput {
  cached: boolean;
  listed: boolean;
  lineShown: boolean;
}

/** Whether the Host's rows have been on screen, whether the user saw it not live since, and how many refreshes there were. */
export interface RefreshState {
  known: boolean;
  /** The next push is a refresh: the user saw the rows as old (a cached start, or the strip's line). */
  pending: boolean;
  count: number;
}

export const NO_REFRESH: RefreshState = { known: false, pending: false, count: 0 };

/**
 * A refresh is the first push after rows that the user saw as old: the cached
 * Listing of an app start, or a Host that the strip showed as not live. It
 * applies at once. A new subscription that no line showed is no refresh: its
 * changes are an order change like any other, and wait for Show when they move
 * a row on screen. A Host that was never seen has nothing to refresh.
 */
export function nextRefresh(state: RefreshState, { cached, listed, lineShown }: RefreshInput): RefreshState {
  const pending = state.pending || (state.known && lineShown && !listed) || (cached && !state.known);
  const known = state.known || cached || listed;
  if (listed && pending) return { known, pending: false, count: state.count + 1 };
  return known === state.known && pending === state.pending ? state : { ...state, known, pending };
}
