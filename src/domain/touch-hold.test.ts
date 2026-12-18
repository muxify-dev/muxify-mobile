import { createTestClock } from '@/lib/test-clock';

import { movesRows, SETTLE_MS, touchHold, type Moves } from './touch-hold';

/** A list is its row ids, and a row's content is "id:content". */
type List = readonly string[];
const ids = (list: List) => list.map((row) => row.split(':')[0]!);
const moves: Moves<List> = (shown, latest) => movesRows(ids(shown), ids(latest));
const same = (a: List, b: List) => a.join() === b.join();

function setup(first: List = ['a:1', 'b:1']) {
  const clock = createTestClock();
  const seen: string[] = [];
  const hold = touchHold<List>(clock, first, (list) => seen.push(list.join(' ')), same);
  return { clock, seen, hold };
}

describe('movesRows', () => {
  it('moves nothing when the ids and their order stay', () => {
    expect(movesRows(['a', 'b'], ['a', 'b'])).toBe(false);
  });

  it.each([
    ['rows after the last one', ['a'], ['a', 'b']],
    ['rows where there were none', [], ['a', 'b']],
  ])('moves nothing for %s', (_, from, to) => {
    expect(movesRows(from, to)).toBe(false);
  });

  it.each([
    ['a row added on top', ['a'], ['b', 'a']],
    ['a row added between', ['a', 'c'], ['a', 'b', 'c']],
    ['the last row dropped', ['a', 'b'], ['a']],
    ['a row dropped', ['a', 'b'], ['b']],
    ['rows reordered', ['a', 'b'], ['b', 'a']],
  ])('moves for %s', (_, from, to) => {
    expect(movesRows(from, to)).toBe(true);
  });
});

describe('touchHold', () => {
  it('shows a change that moves no row at once when no finger is down', () => {
    const { hold, seen } = setup();
    hold.offer(['a:2', 'b:1'], moves);
    expect(seen).toEqual(['a:2 b:1']);
  });

  it('shows a change that moves a row only after SETTLE_MS', () => {
    const { hold, seen, clock } = setup();
    hold.offer(['b:1', 'a:1'], moves);
    clock.advance(SETTLE_MS - 1);
    expect(seen).toEqual([]);
    clock.advance(1);
    expect(seen).toEqual(['b:1 a:1']);
  });

  it('waits for the finger when a touch begins in the settle time, and shows the change when it lifts', () => {
    const { hold, seen, clock } = setup();
    hold.offer(['b:1', 'a:1'], moves);
    clock.advance(SETTLE_MS - 100);
    hold.touching(true);
    clock.advance(5000);
    expect(seen).toEqual([]);
    hold.touching(false);
    expect(seen).toEqual(['b:1 a:1']);
  });

  it('shows a change that moves a row at once when the finger lifts after its settle time', () => {
    const { hold, seen, clock } = setup();
    hold.touching(true);
    hold.offer(['b:1', 'a:1'], moves);
    clock.advance(SETTLE_MS * 4);
    hold.touching(false);
    expect(seen).toEqual(['b:1 a:1']);
  });

  it('holds a change that moves no row while a finger is down', () => {
    const { hold, seen } = setup();
    hold.touching(true);
    hold.offer(['a:2', 'b:1'], moves);
    expect(seen).toEqual([]);
    hold.touching(false);
    expect(seen).toEqual(['a:2 b:1']);
  });

  it('merges the changes that wait: the newest shows and the ones it overtook never do', () => {
    const { hold, seen, clock } = setup();
    hold.touching(true);
    hold.offer(['a:2', 'b:1'], moves);
    hold.offer(['b:1', 'a:2'], moves);
    hold.offer(['b:2', 'a:2', 'c:1'], moves);
    clock.advance(SETTLE_MS);
    hold.touching(false);
    expect(seen).toEqual(['b:2 a:2 c:1']);
  });

  it('shows nothing when the newest value is the one on screen again', () => {
    const { hold, seen, clock } = setup();
    hold.touching(true);
    hold.offer(['a:2', 'b:1'], moves);
    hold.offer(['a:1', 'b:1'], moves);
    hold.touching(false);
    clock.advance(SETTLE_MS * 2);
    expect(seen).toEqual([]);
  });

  it('restarts the settle time when another change arrives, so rows move after the Host is quiet', () => {
    const { hold, seen, clock } = setup();
    hold.offer(['b:1', 'a:1'], moves);
    clock.advance(SETTLE_MS - 100);
    hold.offer(['b:1', 'a:1', 'c:1'], moves);
    clock.advance(SETTLE_MS - 1);
    expect(seen).toEqual([]);
    clock.advance(1);
    expect(seen).toEqual(['b:1 a:1 c:1']);
  });

  it('does not restart the wait for a value that comes again unchanged', () => {
    const { hold, seen, clock } = setup();
    hold.offer(['b:1', 'a:1'], moves);
    clock.advance(SETTLE_MS - 100);
    hold.offer(['b:1', 'a:1'], moves);
    clock.advance(100);
    expect(seen).toEqual(['b:1 a:1']);
  });

  it('shows a change of the user own at once, under a finger too', () => {
    const { hold, seen } = setup();
    hold.touching(true);
    hold.offerOwn(['b:1', 'a:1']);
    expect(seen).toEqual(['b:1 a:1']);
  });

  it('leaves no timer once it settles or stops', () => {
    const { hold, clock } = setup();
    hold.offer(['b:1', 'a:1'], moves);
    expect(clock.pending()).toBe(1);
    hold.stop();
    expect(clock.pending()).toBe(0);
  });
});
