import type { Clock } from '@/lib/clock';

import { watchJsThread } from './stall-watch';

jest.mock('./device-log', () => ({ deviceLog: () => ({ record: jest.fn() }) }));

// A clock whose time moves only when the test says, and whose timer fires
// only when the test fires it: a busy JS thread is a timer fired late.
function manualClock() {
  let now = 0;
  let pending: (() => void) | undefined;
  const clock: Clock = { now: () => now, after: (_ms, fire) => (pending = fire), cancel: () => {} };
  return { clock, fireAt: (at: number) => { now = at; pending?.(); } };
}

describe('watchJsThread', () => {
  it('says nothing while each tick comes about on time', () => {
    const { clock, fireAt } = manualClock();
    const record = jest.fn();
    watchJsThread(clock, record, () => true);
    [1000, 2000, 3500, 4500].forEach(fireAt);
    expect(record).not.toHaveBeenCalled();
  });

  it('says how long the thread did not run a tick', () => {
    const { clock, fireAt } = manualClock();
    const record = jest.fn();
    watchJsThread(clock, record, () => true);
    fireAt(1000);
    fireAt(146000);
    expect(record).toHaveBeenCalledWith('JS thread late by 144.0 s');
  });

  it('counts no time in the background, where iOS suspends the app', () => {
    const { clock, fireAt } = manualClock();
    const record = jest.fn();
    let active = false;
    watchJsThread(clock, record, () => active);
    fireAt(60000);
    active = true;
    fireAt(61000);
    expect(record).not.toHaveBeenCalled();
  });
});
