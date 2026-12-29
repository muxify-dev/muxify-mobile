import type { PaneDirection } from './commands';
import type { Pane } from './tmux-client';
import type { Topology } from './topology';

export interface HeldPick {
  target: { kind: 'window'; id: string } | { kind: 'pane'; window: string; id: string };
  label: string;
  since: number;
  serverPid: number | null;
  /** A page waits for its Window to open. Cancel and a newer pick drop the page with the pick. */
  afterWait?: () => void;
}

/** The nearest touching Pane in the last Layout. At an edge tmux wraps to the opposite side. */
export function paneToward({ panes, activePane }: Topology, direction: PaneDirection): Pane | undefined {
  if (!activePane || !activePane.width || !activePane.height) return;
  const horizontal = direction === 'left' || direction === 'right';
  const backwards = direction === 'left' || direction === 'up';
  const start = (p: Pane) => horizontal ? p.left : p.top;
  const end = (p: Pane) => start(p) + (horizontal ? p.width : p.height);
  const cross = (p: Pane) => horizontal ? p.top : p.left;
  const far = (p: Pane) => cross(p) + (horizontal ? p.height : p.width);
  const limit = Math.max(...panes.map(end));
  const edge = backwards ? (start(activePane) === 0 ? limit : start(activePane) - 1)
    : (end(activePane) === limit ? 0 : end(activePane) + 1);
  return panes.filter((p) => p.id !== activePane.id && p.width && p.height &&
    (backwards ? end(p) : start(p)) === edge && cross(p) < far(activePane) && far(p) > cross(activePane))
    .sort((a, b) => cross(a) - cross(b))[0];
}
