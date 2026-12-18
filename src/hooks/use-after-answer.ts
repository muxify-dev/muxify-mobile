import { useEffect, useRef } from 'react';

/**
 * A tap on a row of a Host that has a Host Problem tries the Host again, and
 * runs the tap's work when the Host answers. It runs at once for a Host with
 * no problem. The wait ends without the work when the try ends in a problem or
 * a refusal.
 */
export function useAfterAnswer({ problem, retrying, answered, failed, retry }: {
  problem: boolean;
  retrying: boolean;
  /** The Host's Topics are the Host's own again. */
  answered: boolean;
  failed: boolean;
  retry: () => void;
}) {
  const pending = useRef<(() => void) | null>(null);
  // Runs after each render, so it sees the render in which the Host answered or did not.
  useEffect(() => {
    const work = pending.current;
    if (work === null || retrying) return;
    if (!problem && answered) {
      pending.current = null;
      work();
    } else if (problem || failed) {
      pending.current = null;
    }
  });
  const run = (work: () => void) => {
    if (!problem) {
      work();
      return;
    }
    pending.current = work;
    retry();
  };
  return { run };
}
