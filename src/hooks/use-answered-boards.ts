import { useState } from 'react';

import type { HostFeedState } from '@/components/home-host-feed';
import type { HostBoard } from '@/domain/one-list';

/**
 * The boards that Home's list hands to the Touch hold, one for each Host that
 * has answered (ADR 0089): a feed reports an empty board before its first
 * answer, and the hold would take that for rows that the user saw. A Host that
 * has answered stays answered while its feed lives, and keeps its last answered
 * board when its state drops back (a try, an install): its rows do not leave
 * with its state.
 */
export function useAnsweredBoards(live: readonly HostFeedState[]): ReadonlyMap<string, HostBoard> {
  const [kept, setKept] = useState<ReadonlyMap<string, HostBoard>>(new Map());
  const ids = new Set(live.map((feed) => feed.host.id));
  const fresh = live.filter((feed) => feed.answered && kept.get(feed.host.id) !== feed.board);
  const gone = [...kept.keys()].filter((hostId) => !ids.has(hostId));
  // State set in the render that sees the change, so the list draws no frame with a stale set.
  if (fresh.length > 0 || gone.length > 0) {
    const next = new Map([...kept, ...fresh.map((feed) => [feed.host.id, feed.board] as const)]);
    for (const hostId of gone) next.delete(hostId);
    setKept(next);
  }
  return kept;
}
