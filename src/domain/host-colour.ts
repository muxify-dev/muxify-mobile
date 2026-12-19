/** The palette of Host colours, in the order a new Host takes them (ADR 0084): the iOS system colours. */
export const HOST_COLOURS = ['blue', 'orange', 'green', 'purple', 'pink', 'teal', 'yellow', 'red'] as const;

export type HostColour = (typeof HOST_COLOURS)[number];

export function parseHostColour(raw: unknown): HostColour | undefined {
  return HOST_COLOURS.find((colour) => colour === raw);
}

/**
 * The colour a Host that is added now takes: the first palette colour that none
 * of `taken` has; when all eight are taken, the least used one, the first of
 * them, so the palette cycles.
 */
export function colourForNewHost(taken: readonly HostColour[]): HostColour {
  const uses = (colour: HostColour) => taken.filter((each) => each === colour).length;
  const least = Math.min(...HOST_COLOURS.map(uses));
  return HOST_COLOURS.find((colour) => uses(colour) === least)!;
}

/**
 * The colour of each Host in Settings order, given the colour each has stored
 * (undefined for none). A stored colour stays. A Host with none takes the
 * colour a new Host would take next to the colours stored and given so far:
 * the one-time migration of records from before a Host's colour was stored.
 */
export function withColours(stored: readonly (HostColour | undefined)[]): HostColour[] {
  const taken = stored.filter((colour): colour is HostColour => colour !== undefined);
  return stored.map((colour) => {
    if (colour !== undefined) return colour;
    const given = colourForNewHost(taken);
    taken.push(given);
    return given;
  });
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
