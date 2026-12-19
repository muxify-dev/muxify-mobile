/**
 * How Home says which Host a card or a Session row belongs to (ADR 0086): the
 * Host's name in grey at the end of the line, on every shown Host but the first
 * in Settings order, and only while more than one Host is shown. VoiceOver and
 * the long-press menu name the Host on every row of every shown Host then.
 */
export interface HostNaming {
  /** The Host's name, for the row's accessibility label and the first section title of its menu. */
  name: string;
  /** Whether the row draws the name: false for the first shown Host. */
  drawn: boolean;
}

/** The naming of each shown Host by id, in Settings order, or null while one Host or none is shown. */
export function hostNamings(shown: readonly { id: string; displayName: string }[]): ReadonlyMap<string, HostNaming> | null {
  if (shown.length < 2) return null;
  return new Map(shown.map((host, at) => [host.id, { name: host.displayName, drawn: at > 0 }]));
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
