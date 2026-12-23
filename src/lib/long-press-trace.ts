/**
 * The Log lines of a long press in the Terminal View, from the layer of the
 * app that took the finger (D4).
 *
 * A long press that seems to do nothing must leave a line that says where it
 * ended. A touch shorter than `MEANT_AS_PRESS_MS` is a tap or the start of a
 * scroll, and gets no line: these lines are always on, and must not fill the
 * Log.
 */

/** A finger down this long and still was meant as a long press, if it ends early. */
export const MEANT_AS_PRESS_MS = 200;

/**
 * How a long press ended. `began` it took. `noText` it took, with no text
 * under it, so only Paste is offered. `drifted` the finger moved past the
 * press's slop first. `lifted` it lifted first. `cancelled` the system or
 * another gesture took the touch first.
 */
export type PressOutcome = 'began' | 'noText' | 'drifted' | 'lifted' | 'cancelled';

/** The layer that timed the press: the mouse layer of the app, or the Surface. */
export type PressSource = 'mouse layer' | 'Surface';

/**
 * The Log line for a press, or null for a touch too short to be meant as a
 * press. `heldMs` is how long the finger was down, when the layer knows it.
 */
export function pressTraceLine(source: PressSource, outcome: PressOutcome, heldMs?: number): string | null {
  const early = outcome === 'drifted' || outcome === 'lifted' || outcome === 'cancelled';
  if (early && heldMs !== undefined && heldMs < MEANT_AS_PRESS_MS) return null;
  const after = heldMs === undefined ? '' : ` after ${Math.round(heldMs)} ms`;
  switch (outcome) {
    case 'began':
      return `long press began on the ${source}${after}`;
    case 'noText':
      return `long press on the ${source} found no text: Paste only`;
    case 'drifted':
      return `long press on the ${source} drifted past its slop${after}`;
    case 'lifted':
      return `long press on the ${source} lifted early${after}`;
    case 'cancelled':
      return `long press on the ${source} was taken away${after}`;
  }
}
