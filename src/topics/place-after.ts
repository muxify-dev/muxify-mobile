import { deviceHostStore } from '@/storage/device-store';
import { shownHosts, type Host } from '@/storage/records';
import { appConnections } from '@/tmux/ssh-connection';

import type { EnvironmentSnapshot } from './environment';
import type { EnvironmentCommand } from './host-write-request';
import { compareKeys, LONGEST_PUT, type SortKey } from './sort-key';

/** The key of the last card above the Bench line, or undefined for a Host that has no such card or sends no keys. */
function lastKeyAbove({ pinned, unpinned }: EnvironmentSnapshot): SortKey | undefined {
  return latest([...pinned, ...unpinned.above].map((card) => card.sortKey));
}

/** The commands that put a card last above the Bench line: New Topic, Unbench and Unpin. */
const PLACING = ['create', 'unbench_topic', 'unpin'] as const;

/**
 * A command that puts a card last above the Bench line, with the key that the
 * card goes `after`, so it is last in Home's one list and not only on its own
 * Host (ADR 0113). Any other command stays as it is.
 */
export async function placed(host: Host, command: EnvironmentCommand): Promise<EnvironmentCommand> {
  const name = PLACING.find((each) => each in command);
  if (name === undefined) return command;
  const after = await lastKeyOfAll(host);
  return after === undefined ? command : { [name]: { ...(command[name] as object), after } };
}

/** Undefined when Home shows no other Host, or when `host` would not take the key: it then puts the card last above its own line. */
async function lastKeyOfAll(host: Host): Promise<SortKey | undefined> {
  const records = await deviceHostStore().load();
  const listed = new Set([host.id, ...shownHosts(records).map((each) => each.id)]);
  if (listed.size < 2) return undefined;
  const connections = appConnections();
  const server = connections.listing(host.id)?.server;
  if (server?.kind !== 'live' || server.placeAfter !== true) return undefined;
  const after = latest([...listed].map((id) => {
    // The saved Listing is what Home draws for a Host that has not answered yet.
    const snapshot = connections.listing(id)?.received?.snapshot ?? records.listings.find((saved) => saved.hostId === id)?.snapshot;
    return snapshot && lastKeyAbove(snapshot);
  }));
  return after !== undefined && after.length <= LONGEST_PUT ? after : undefined;
}

const latest = (keys: readonly (SortKey | undefined)[]): SortKey | undefined =>
  keys.reduce((last, key) => (key !== undefined && (last === undefined || compareKeys(key, last) > 0) ? key : last), undefined);
