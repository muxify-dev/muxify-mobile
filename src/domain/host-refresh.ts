/**
 * What the phone shows of one Host's Listing, for the refresh rule of ADR 0083:
 * `cached` rows are an earlier Listing that the Host has not answered again,
 * `listed` says its Listing is the newest, and `seenNotLive` says the Host shows
 * itself as not live (a glyph on its cards, an item in the status button).
 */
export interface RefreshInput {
  cached: boolean;
  listed: boolean;
  seenNotLive: boolean;
}

/** Whether the Host's rows have been on screen, whether the user saw it not live since, and how many refreshes there were. */
export interface RefreshState {
  known: boolean;
  /** The next push is a refresh: the user saw the rows as old (a cached start, or a Host that showed as not live). */
  pending: boolean;
  count: number;
}

export const NO_REFRESH: RefreshState = { known: false, pending: false, count: 0 };

/**
 * A refresh is the first push after rows that the user saw as old: the cached
 * Listing of an app start, or a Host that showed as not live. It
 * applies at once. A new subscription that showed no state is no refresh: its
 * changes are an order change like any other, and wait for Show when they move
 * a row on screen. A Host that was never seen has nothing to refresh.
 */
export function nextRefresh(state: RefreshState, { cached, listed, seenNotLive }: RefreshInput): RefreshState {
  const pending = state.pending || (state.known && seenNotLive && !listed) || (cached && !state.known);
  const known = state.known || cached || listed;
  if (listed && pending) return { known, pending: false, count: state.count + 1 };
  return known === state.known && pending === state.pending ? state : { ...state, known, pending };
}
