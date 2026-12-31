import { useEffect, useRef, useState } from 'react';

import { systemClock, type Timer } from '@/lib/clock';

import { useWaitRule } from './use-wait-rule';

export interface RetriedRead {
  isPending: boolean;
  error: { reason: string } | null;
  retry: () => void;
}

/**
 * What a read of the chat says now. A quick read says nothing. A retry says so for at least a second, so that a read
 * that fails again at once still answers the tap, and from 8 s it is `slow`. A new `source` forgets the retry.
 */
export function useReadRetry(read: RetriedRead, source: string | null): {
  says: 'loading' | 'trying' | 'slow' | 'failed' | null;
  retry: () => void;
} {
  const waiting = useWaitRule(read.isPending);
  const [attempt, setAttempt] = useState<{ source: string | null; stage: 'minimum' | 'pending' | 'slow' } | null>(null);
  // Set until the first second of a retry ends: a second tap in the same frame does not read twice.
  const minimum = useRef<Timer | null>(null);
  const slow = useRef<Timer | null>(null);
  const trying = attempt !== null && attempt.source === source && (attempt.stage === 'minimum' || read.isPending);
  if (!trying && attempt !== null) setAttempt(null);
  useEffect(() => () => {
    systemClock.cancel(minimum.current);
    systemClock.cancel(slow.current);
    minimum.current = null;
  }, [source]);
  const retry = () => {
    if (minimum.current || read.isPending || trying) return;
    systemClock.cancel(slow.current);
    setAttempt({ source, stage: 'minimum' });
    minimum.current = systemClock.after(1000, () => { minimum.current = null; setAttempt((last) => last && { ...last, stage: 'pending' }); });
    slow.current = systemClock.after(8000, () => setAttempt((last) => last && { ...last, stage: 'slow' }));
    read.retry();
  };
  const says = trying ? (attempt.stage === 'slow' ? 'slow' : 'trying') : read.error ? 'failed' : waiting ? 'loading' : null;
  return { says, retry };
}
