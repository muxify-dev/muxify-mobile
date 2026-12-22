import { useEffect, useState } from 'react';

import { systemClock, type Clock } from '@/lib/clock';

/** How long the flashed Layout Map stays after the last Pane switch. */
export const PANE_SWITCH_FLASH_MS = 1500;

/** The last Pane the screen knew, and the one whose switch the map shows: '' for none. */
const NONE = { known: '', flashed: '' };

/**
 * Whether the flashed Layout Map shows: for a short time after the active Pane
 * changes from one known Pane to another, by any route, in a Window that has
 * more than one Pane.
 *
 * `arrived` is false while the Attach connects or reconnects. The Pane it
 * arrives on is no switch.
 */
export function usePaneSwitchFlash(
  activePaneId: string,
  paneCount: number,
  arrived: boolean,
  clock: Clock = systemClock,
): boolean {
  const [seen, setSeen] = useState(NONE);
  // Worked out in the render, so the map comes with the Topology that moved.
  // A Topology between two Windows can name no Pane: the last known one stands.
  const next = !arrived
    ? NONE
    : activePaneId === '' || activePaneId === seen.known
      ? seen
      : { known: activePaneId, flashed: seen.known === '' ? '' : activePaneId };
  if (next !== seen) setSeen(next);

  // A new Pane in `flashed` restarts the time.
  const { flashed } = next;
  useEffect(() => {
    if (flashed === '') return;
    const timer = clock.after(PANE_SWITCH_FLASH_MS, () => setSeen((now) => ({ ...now, flashed: '' })));
    return () => clock.cancel(timer);
  }, [flashed, clock]);

  return flashed !== '' && paneCount > 1;
}
