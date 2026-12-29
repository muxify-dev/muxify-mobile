import { createTestClock } from '@/lib/test-clock';

import { MIN_STEP_MS, MIN_TRY_MS, pacedSteps, type PacedShown } from './paced-steps';

type Step = 'a' | 'b' | 'c';

function setup() {
  const clock = createTestClock();
  const seen: string[] = [];
  const paced = pacedSteps<Step, string>(clock, (shown: PacedShown<Step, string>) => seen.push(shown.kind === 'done' ? `done ${shown.result}` : shown.step));
  return { clock, seen, paced };
}

describe('pacedSteps', () => {
  it('shows the first step at once, in place of the start', () => {
    const { paced, seen } = setup();
    paced.start('a');
    paced.step('b');
    expect(seen).toEqual(['a', 'b']);
  });

  it('keeps the placeholder when the first step is the same', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    paced.step('a');
    clock.advance(5000);
    expect(seen).toEqual(['a']);
  });

  it('holds a step for MIN_STEP_MS, then shows the newest waiting one and never the ones it overtook', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    paced.step('a');
    clock.advance(100);
    paced.step('b');
    clock.advance(100);
    paced.step('c');
    expect(seen).toEqual(['a']);
    clock.advance(MIN_STEP_MS - 200 - 1);
    expect(seen).toEqual(['a']);
    clock.advance(1);
    expect(seen).toEqual(['a', 'c']);
  });

  it('shows a step at once when the shown one has had its time', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    paced.step('a');
    clock.advance(MIN_STEP_MS + 50);
    paced.step('b');
    expect(seen).toEqual(['a', 'b']);
  });

  it('shows the end at once when the try has run past MIN_TRY_MS, with no wait for the step to age', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    paced.step('a');
    clock.advance(MIN_TRY_MS + 100);
    paced.step('b');
    paced.end('ok');
    expect(seen).toEqual(['a', 'b', 'done ok']);
    clock.advance(5000);
    expect(seen).toEqual(['a', 'b', 'done ok']);
  });

  it('holds the end back until MIN_TRY_MS from the start', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    clock.advance(100);
    paced.end('ok');
    expect(seen).toEqual(['a']);
    clock.advance(MIN_TRY_MS - 100 - 1);
    expect(seen).toEqual(['a']);
    clock.advance(1);
    expect(seen).toEqual(['a', 'done ok']);
  });

  it('drops a step that comes after the end, and a pending step the end overtakes', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    paced.step('a');
    clock.advance(100);
    paced.step('b');
    paced.end('ok');
    paced.step('c');
    clock.advance(5000);
    expect(seen).toEqual(['a', 'done ok']);
    expect(clock.pending()).toBe(0);
  });

  it('ignores a second start while a try runs, and starts again after the end', () => {
    const { paced, seen, clock } = setup();
    expect(paced.start('a')).toBe(true);
    expect(paced.start('b')).toBe(false);
    clock.advance(MIN_TRY_MS);
    paced.end('ok');
    expect(paced.start('c')).toBe(true);
    expect(seen).toEqual(['a', 'done ok', 'c']);
  });

  it('stops without showing and leaves no timer', () => {
    const { paced, seen, clock } = setup();
    paced.start('a');
    paced.step('a');
    paced.step('b');
    paced.end('ok');
    paced.stop();
    clock.advance(5000);
    expect(seen).toEqual(['a']);
    expect(clock.pending()).toBe(0);
  });
});
