/** The palette of Host colours, in the order a new Host takes them (ADR 0084): the iOS system colours. */
export const HOST_COLOURS = ['blue', 'orange', 'green', 'purple', 'pink', 'teal', 'yellow', 'red'] as const;

export type HostColour = (typeof HOST_COLOURS)[number];

/** A Host as the colours see it: its id and the colour the user picked, if any. */
export interface ColouredHost {
  id: string;
  colour?: HostColour;
}

/** Reads a saved colour. Anything that is not one of the palette's names reads as no pick. */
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

/** Whether Home draws colour marks: only when more than one Host is shown on it. */
export function marksShown(shownHostCount: number): boolean {
  return shownHostCount > 1;
}
