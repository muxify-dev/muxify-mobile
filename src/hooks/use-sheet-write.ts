import { useEffect, useRef, useState } from 'react';

import type { PendingAction } from '@/domain/pending-action';
import { systemClock, type Timer } from '@/lib/clock';
import type { Ask } from '@/topics/ask';

import { SHEET, useHostWrite } from './use-host-write';
import type { Shown } from './use-pending-action';

/** A short write can finish before React paints. Keep the button's words
 * for one second, including on success. A user who leaves in that second
 * must not be sent back a second time when the timer ends. */
export function useSheetWrite(hostId: string) {
  const action = useHostWrite(hostId);
  // A new Host pick changes the next Save. Check stays on the Host of the last one.
  const checkSent = useRef(action.check);
  const [working, setWorking] = useState<PendingAction<unknown> | null>(null);
  const active = useRef<{ timer: Timer; finish: () => void } | null>(null);
  useEffect(() => () => {
    const run = active.current;
    if (run) {
      active.current = null;
      systemClock.cancel(run.timer);
      run.finish();
    }
  }, []);

  const run = async <T,>(step: 'sending' | 'checking', perform: () => Promise<T | undefined>) => {
    if (active.current) return;
    setWorking({ kind: 'pending', target: 'one', placeholder: SHEET.placeholder, step, since: systemClock.now() });
    const minimum = new Promise<void>((finish) => {
      active.current = { timer: systemClock.after(1000, finish), finish };
    });
    const [answer] = await Promise.all([perform(), minimum]);
    if (!active.current) return;
    active.current = null;
    setWorking(null);
    return answer;
  };
  return {
    ...action,
    state: working ?? action.state,
    busy: () => active.current !== null || action.busy(),
    start: <T,>(ask: Ask<T>, shown: Shown) => run('sending', () => {
      checkSent.current = action.check;
      return action.start(ask, shown);
    }),
    check: <T,>(ask: Ask<T>) => run('checking', () => checkSent.current(ask)),
  };
}
