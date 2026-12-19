/**
 * A running Session of any Host, as the list of Sessions across Hosts orders it
 * (ADR 0085). `key` names the Session through a rename: its tmux id with its
 * Host, or its name where the Host gave no id.
 */
export interface SessionEntry {
  key: string;
  hostId: string;
  /** The Host's place in Settings. */
  hostRank: number;
  /** The Session's place in its Host's own list, which is tmux's order. */
  position: number;
  name: string;
  /** tmux's last activity time of the Session. Undefined when the Host's Listing does not say. */
  activity: number | undefined;
}

/**
 * The most recent activity first; a tie goes to the Host's place in Settings,
 * then to the name. A Session with no activity goes after all that have one,
 * in its Host's own order.
 */
export function byActivity(left: SessionEntry, right: SessionEntry): number {
  if (left.activity !== undefined && right.activity !== undefined) {
    return right.activity - left.activity || left.hostRank - right.hostRank || compareText(left.name, right.name);
  }
  if (left.activity !== undefined) return -1;
  if (right.activity !== undefined) return 1;
  return left.hostRank - right.hostRank || left.position - right.position;
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * The order that a list of Sessions keeps while it is on screen. `keys` is the
 * sequence at the time it was last settled and `hosts` the Hosts that had
 * answered then, so a Host's first answer is told from a Session that is new.
 */
export interface FrozenOrder {
  hosts: readonly string[];
  keys: readonly string[];
}

/**
 * The Sessions in the order they keep on screen: the frozen sequence for those
 * still there, new Sessions of a Host that has been seen at the end (most recent
 * first), and the Sessions of a Host that answers for the first time among
 * them by activity. With no frozen order, the Sessions by activity.
 */
export function arrange(frozen: FrozenOrder | null, entries: readonly SessionEntry[]): SessionEntry[] {
  const sorted = [...entries].sort(byActivity);
  if (frozen === null) return sorted;
  const seen = new Set(frozen.hosts);
  const place = new Map(frozen.keys.map((key, at) => [key, at]));
  const known = sorted.filter((entry) => seen.has(entry.hostId));
  const kept = known.filter((entry) => place.has(entry.key)).sort((left, right) => place.get(left.key)! - place.get(right.key)!);
  const arranged = [...kept, ...known.filter((entry) => !place.has(entry.key))];
  let from = 0;
  for (const late of sorted.filter((entry) => !seen.has(entry.hostId))) {
    const at = arranged.findIndex((entry, index) => index >= from && byActivity(late, entry) < 0);
    from = at === -1 ? arranged.length : at;
    arranged.splice(from, 0, late);
    from += 1;
  }
  return arranged;
}

/**
 * The order to keep after `entries` and the Hosts that `answered`: `previous`
 * itself while nothing in it changed (so a state can hold it), else the
 * arrangement now. With no previous order it is the Sessions by activity, which
 * is how a list settles when it comes on screen.
 *
 * A Host counts as seen only while it is in `answered` and has a Session in
 * `entries`: a Host that answered with a problem or with no Session, or that
 * left and came back, lists its Sessions by activity, not at the end.
 */
export function freeze(previous: FrozenOrder | null, entries: readonly SessionEntry[], answered: readonly string[]): FrozenOrder {
  const keys = arrange(previous, entries).map((entry) => entry.key);
  const listing = new Set(entries.map((entry) => entry.hostId));
  const hosts = [...new Set([...(previous?.hosts ?? []), ...answered])].filter((id) => answered.includes(id) && listing.has(id));
  const same = previous !== null && sameList(previous.keys, keys) && sameList(previous.hosts, hosts);
  return same ? previous : { hosts, keys };
}

const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((item, at) => item === right[at]);
