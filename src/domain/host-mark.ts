import { findEnabledHost, shownHosts, type Records } from '@/storage/records';

/**
 * How Home says which Host a card or a Session row belongs to (ADR 0111): the
 * Host's name in grey at the end of the line, only while more than one Host is
 * shown. VoiceOver and the long-press menu name the Host then too.
 */
export interface HostNaming {
  name: string;
}

/** The naming of each shown Host by id, in Settings order, or null while one Host or none is shown. */
export function hostNamings(shown: readonly { id: string; displayName: string }[]): ReadonlyMap<string, HostNaming> | null {
  if (shown.length < 2) return null;
  return new Map(shown.map((host) => [host.id, { name: host.displayName }]));
}

/**
 * The name that a screen of one Host shows (ADR 0111), or undefined while Home shows no other Host. A Host that is
 * hidden on Home is named beside one shown Host, because a link can open it there.
 */
export function nameOfHost(records: Pick<Records, 'hosts'>, hostId: string): string | undefined {
  if (!shownHosts(records).some((host) => host.id !== hostId)) return undefined;
  return findEnabledHost(records, hostId)?.displayName;
}

const ON_HOST = ', on ';

/** What a card's label ends with while more than one Host is on: ", on {Host name}". */
export function onHostLabel(label: string, hostName: string | undefined): string {
  return hostName === undefined ? label : `${label}${ON_HOST}${hostName}`;
}

/** Whether `has` is `label`, or `label` with the Host suffix of `onHostLabel`. */
export function isLabelOnHost(has: string, label: string): boolean {
  return has === label || has.startsWith(`${label}${ON_HOST}`);
}
