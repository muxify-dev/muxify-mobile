import { useEffect, useState } from 'react';

import { nextWaitNoteAt, waitNote } from '@/domain/wait-note';
import { systemClock, type Timer } from '@/lib/clock';

/** The note of a wait that is drawn in place, not by `NoticeLayer`: null until `waiting` has held for long, and again when it ends. */
export function useWaitNote(waiting: boolean): string | null {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!waiting) return undefined;
    const began = systemClock.now();
    let timer: Timer | null = null;
    const arm = () => {
      const ran = systemClock.now() - began;
      const next = nextWaitNoteAt(ran);
      timer = next === null ? null : systemClock.after(next - ran, () => {
        setNote(waitNote(systemClock.now() - began));
        arm();
      });
    };
    arm();
    return () => {
      systemClock.cancel(timer);
      setNote(null);
    };
  }, [waiting]);
  return waiting ? note : null;
}
