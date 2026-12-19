/** The palette of Host colours, in the order a new Host takes them (ADR 0084): the iOS system colours. */
export const HOST_COLOURS = ['blue', 'orange', 'green', 'purple', 'pink', 'teal', 'yellow', 'red'] as const;

export type HostColour = (typeof HOST_COLOURS)[number];

export interface ColouredHost {
  id: string;
  colour?: HostColour;
}

export function parseHostColour(raw: unknown): HostColour | undefined {
  return HOST_COLOURS.find((colour) => colour === raw);
}

/**
 * The colour each Host shows. A pick stays as it is. A Host with no pick takes
 * the first palette colour that no other Host has, in the order of `hosts`; when
 * all eight are taken it takes the least used one, the first of them, so the
 * palette cycles. Computed on each read, so a removed Host frees its colour.
 */
export function hostColours(hosts: readonly ColouredHost[]): ReadonlyMap<string, HostColour> {
  const colours = new Map<string, HostColour>();
  const uses = new Map<HostColour, number>(HOST_COLOURS.map((colour) => [colour, 0]));
  const take = (host: ColouredHost, colour: HostColour) => {
    colours.set(host.id, colour);
    uses.set(colour, uses.get(colour)! + 1);
  };
  for (const host of hosts) if (host.colour !== undefined) take(host, host.colour);
  for (const host of hosts) {
    if (host.colour !== undefined) continue;
    const least = Math.min(...uses.values());
    take(host, HOST_COLOURS.find((colour) => uses.get(colour) === least)!);
  }
  return colours;
}

/** The colour a Host that is about to be added would get: the first one that no saved Host has. */
export function colourForNewHost(hosts: readonly ColouredHost[]): HostColour {
  const id = '\0new';
  return hostColours([...hosts, { id }]).get(id)!;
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

export function marksShown(shownHostCount: number): boolean {
  return shownHostCount > 1;
}
