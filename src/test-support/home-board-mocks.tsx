import { useEffect, type ReactNode } from 'react';

import type { Frame } from '@/domain/viewport-probe';

type OnFrame = ((frame: Frame) => void) | undefined;

/** A row that answers every probe with a frame inside the scroll view: every row is on screen. */
function OnScreen({ onFrame, children = null }: { onFrame?: OnFrame; children?: ReactNode }) {
  useEffect(() => onFrame?.({ y: 0, height: 10 }));
  return children;
}

/** `home-list-parts` with rows that are all on screen, over the parts' own constants. */
export function listPartsOnScreen(actual: object) {
  return { ...actual, GroupedRow: OnScreen, GroupTitle: OnScreen };
}
