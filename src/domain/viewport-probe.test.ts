import { createTestClock } from '@/lib/test-clock';

import { LIMIT_MS, QUIET_MS, viewportProbe } from './viewport-probe';

describe('viewportProbe', () => {
  function setup() {
    const clock = createTestClock();
    const probe = viewportProbe(clock);
    const answers: (ReadonlySet<string> | null)[] = [];
    const ask = () => probe.probe((ids) => answers.push(ids));
    return { clock, probe, answers, ask };
  }

  it('answers with the rows that touch the scroll view, once the frames are quiet', () => {
    const { clock, probe, answers, ask } = setup();
    probe.container({ y: 100, height: 600 });
    ask();
    expect(probe.probing()).toBe(true);
    probe.frame('above', { y: 40, height: 50 });
    probe.frame('edge-top', { y: 80, height: 30 });
    probe.frame('inside', { y: 300, height: 50 });
    probe.frame('edge-bottom', { y: 690, height: 30 });
    probe.frame('below', { y: 700, height: 50 });
    clock.advance(QUIET_MS - 1);
    expect(answers).toEqual([]);
    clock.advance(1);
    expect(answers).toEqual([new Set(['edge-top', 'inside', 'edge-bottom'])]);
    expect(probe.probing()).toBe(false);
  });

  it('waits for the frames that still come, not for the first quiet', () => {
    const { clock, probe, answers, ask } = setup();
    probe.container({ y: 0, height: 100 });
    ask();
    probe.frame('a', { y: 0, height: 10 });
    clock.advance(QUIET_MS - 1);
    probe.frame('b', { y: 10, height: 10 });
    clock.advance(QUIET_MS - 1);
    expect(answers).toEqual([]);
    clock.advance(1);
    expect(answers).toEqual([new Set(['a', 'b'])]);
  });

  it('answers null when no row answers in time', () => {
    const { clock, probe, answers, ask } = setup();
    probe.container({ y: 0, height: 100 });
    ask();
    clock.advance(LIMIT_MS);
    expect(answers).toEqual([null]);
    expect(probe.probing()).toBe(false);
  });

  it('answers null at once, with no probe, when the scroll view has told no frame', () => {
    const { probe, answers, ask } = setup();
    ask();
    expect(answers).toEqual([null]);
    expect(probe.probing()).toBe(false);
  });

  it('says whether the frame of the scroll view is another one', () => {
    const { probe } = setup();
    expect(probe.container({ y: 0, height: 100 })).toBe(true);
    expect(probe.container({ y: 0, height: 100 })).toBe(false);
    expect(probe.container({ y: 0, height: 60 })).toBe(true);
    expect(probe.container({ y: 40, height: 60 })).toBe(true);
  });

  it('ignores a frame when no probe runs, and tells its listeners when it starts and ends', () => {
    const { clock, probe, ask } = setup();
    const heard = jest.fn();
    probe.subscribe(heard);
    probe.frame('a', { y: 0, height: 10 });
    expect(heard).not.toHaveBeenCalled();
    probe.container({ y: 0, height: 100 });
    ask();
    probe.frame('a', { y: 0, height: 10 });
    clock.advance(QUIET_MS);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('starts a probe that is asked in the answer of another a tick later, so the rows drop their modifier and get it again', () => {
    const { clock, probe, answers, ask } = setup();
    probe.container({ y: 0, height: 100 });
    probe.probe(() => {
      ask();
      // The rows still have the first probe's modifier.
      expect(probe.probing()).toBe(false);
    });
    probe.frame('a', { y: 0, height: 10 });
    clock.advance(QUIET_MS);
    expect(probe.probing()).toBe(true);
    probe.frame('a', { y: 0, height: 10 });
    clock.advance(QUIET_MS);
    expect(answers).toEqual([new Set(['a'])]);
    expect(probe.probing()).toBe(false);
  });

  it('leaves no timer and no answer after cancel, whether it runs or waits a tick', () => {
    const { clock, probe, answers, ask } = setup();
    probe.container({ y: 0, height: 100 });
    ask();
    probe.frame('a', { y: 0, height: 10 });
    probe.cancel();
    expect(probe.probing()).toBe(false);
    expect(clock.pending()).toBe(0);
    clock.advance(LIMIT_MS);
    expect(answers).toEqual([]);
  });
});
