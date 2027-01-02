import { enabledHosts, type Host, type Records } from '@/storage/records';

/**
 * What a `muxify://select` link names: the machine by its short name, as another program knows it, and a Session by
 * its name or a Topic by its id. A part that the link leaves out is empty.
 */
export interface SelectLink {
  machine: string;
  session: string;
  topic: string;
}

/** Reads the link's query. Any program can write one, so a part given twice counts once. */
export function parseSelectLink(params: Record<string, string | string[] | undefined>): SelectLink {
  const one = (name: string) => [params[name]].flat()[0] ?? '';
  return { machine: one('host').trim(), session: one('session'), topic: one('topic') };
}

/**
 * The enabled Host that is `machine`, in any case: the one with that name, else the one with that address or that first
 * label of its address, as `desktop` is of `desktop.tail1234.ts.net`. With more than one, the first in the user's order.
 */
export function findHostOfMachine(records: Pick<Records, 'hosts'>, machine: string): Host | undefined {
  const wanted = machine.toLowerCase();
  if (wanted === '') return undefined;
  const hosts = enabledHosts(records);
  return hosts.find((host) => host.displayName.trim().toLowerCase() === wanted)
    ?? hosts.find((host) => addressNames(host.address.toLowerCase()).includes(wanted));
}

/** An IP address has no labels: `100` must not find `100.64.0.1`. */
function addressNames(address: string): string[] {
  return /^[\d.]+$/.test(address) ? [address] : [address, address.split('.')[0]!];
}
