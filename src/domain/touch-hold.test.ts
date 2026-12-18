import { createTestClock } from '@/lib/test-clock';

import { CAP_MS, holdOrder, movesRows, rowHold, SETTLE_MS, type Arrival, type RowHold } from './touch-hold';

/** A row is "id:content"; its height is its id's first letter, so "a" rows are tall and the rest short. */
interface Row { id: string; height: string; content: string }
const row = (text: string): Row => {
  const [id, content = '', height = 's'] = text.split(':');
  return { id: id!, height, content };
};
const rows = (...texts: string[]) => texts.map(row);
const show = (list: readonly Row[]) => list.map((each) => `${each.id}${each.content}${each.height === 's' ? '' : `/${each.height}`}`).join(' ');
const refresh = (shown: Row, newest: Row): Row => ({ ...shown, content: newest.content });

describe('movesRows', () => {
  it('moves nothing when the keys and their order stay', () => {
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

describe('holdOrder', () => {
  it('is the newest rows with no hold, or when the order is the same', () => {
    const newest = rows('a:2', 'b:2');
    expect(holdOrder(undefined, newest, refresh)).toBe(newest);
    expect(holdOrder(rows('a:1', 'b:1'), newest, refresh)).toBe(newest);
  });

  it('keeps the shown order with the newest content, keeps a dropped row as it was, and leaves a new one out', () => {
    const held = holdOrder(rows('a:1', 'b:1', 'c:1'), rows('c:2', 'a:2', 'd:2'), refresh);
    expect(show(held)).toBe('a2 b1 c2');
  });

  it('takes a row whose height changed as another row: it keeps the old one', () => {
    expect(show(holdOrder(rows('a:1', 'b:1'), rows('a:2:t', 'b:2'), refresh))).toBe('a1 b2');
  });
});

describe('rowHold', () => {
  const owner = {};
  function setup(first: readonly string[] = ['a:1', 'b:1'], hosts: Record<string, readonly string[]> = { h: first }) {
    const clock = createTestClock();
    const hold: RowHold<Row> = rowHold<Row>(clock, refresh);
    hold.order(Object.keys(hosts));
    for (const [id, list] of Object.entries(hosts)) hold.report(id, owner, rows(...list), 'host');
    const send = (id: string, list: readonly string[], arrival: Arrival = 'host') => hold.report(id, owner, rows(...list), arrival);
    const seen = (id = 'h', ...list: string[]) => show(hold.view(id, owner, rows(...list)));
    return { clock, hold, send, seen };
  }

  it('shows a change that moves no row at once when no finger is down', () => {
    const { send, seen, hold } = setup();
    send('h', ['a:2', 'b:2']);
    expect(show(hold.view('h', owner, rows('a:2', 'b:2')))).toBe('a2 b2');
    expect(seen('h', 'b:3', 'a:3')).toBe('a3 b3');
  });

  it('shows a change that moves a row after SETTLE_MS, with the content of the newest at once', () => {
    const { send, seen, clock } = setup();
    send('h', ['b:2', 'a:2']);
    expect(seen('h', 'b:2', 'a:2')).toBe('a2 b2');
    clock.advance(SETTLE_MS - 1);
    expect(seen('h', 'b:2', 'a:2')).toBe('a2 b2');
    clock.advance(1);
    expect(seen('h', 'b:2', 'a:2')).toBe('b2 a2');
  });

  it('shows a mark at once while a finger is down, and the order only after the finger lifts', () => {
    const { send, seen, hold, clock } = setup();
    hold.touching(true);
    send('h', ['b:2', 'a:2']);
    send('h', ['b:3', 'a:3', 'c:3']);
    clock.advance(10 * SETTLE_MS);
    expect(seen('h', 'b:3', 'a:3', 'c:3')).toBe('a3 b3');
    hold.touching(false);
    expect(seen('h', 'b:3', 'a:3', 'c:3')).toBe('b3 a3 c3');
  });

  it('keeps rows added after the last one for a finger too', () => {
    const { send, seen, hold } = setup();
    hold.touching(true);
    send('h', ['a:1', 'b:1', 'c:1']);
    expect(seen('h', 'a:1', 'b:1', 'c:1')).toBe('a1 b1');
    hold.touching(false);
    expect(seen('h', 'a:1', 'b:1', 'c:1')).toBe('a1 b1 c1');
  });

  it('never shows a move to a touch that began while it waited, nor in the SETTLE_MS after the last move', () => {
    const { send, seen, hold, clock } = setup();
    send('h', ['b:1', 'a:1']);
    clock.advance(SETTLE_MS - 100);
    hold.touching(true);
    clock.advance(1000);
    hold.touching(false);
    // The touch ended long after the arrival: the move shows at once.
    expect(seen('h', 'b:1', 'a:1')).toBe('b1 a1');

    send('h', ['a:1', 'b:1']);
    hold.touching(true);
    hold.touching(false);
    expect(seen('h', 'a:1', 'b:1')).toBe('b1 a1');
    clock.advance(SETTLE_MS);
    expect(seen('h', 'a:1', 'b:1')).toBe('a1 b1');
  });

  it('restarts the settle time only for a change that moves rows: a mark every 300 ms does not delay the move', () => {
    const { send, seen, clock } = setup();
    send('h', ['b:1', 'a:1']);
    for (const content of ['2', '3']) {
      clock.advance(200);
      send('h', [`b:${content}`, `a:${content}`]);
      expect(seen('h', `b:${content}`, `a:${content}`)).toBe(`a${content} b${content}`);
    }
    clock.advance(100);
    expect(seen('h', 'b:3', 'a:3')).toBe('b3 a3');
  });

  it('restarts the settle time for each new move, and shows the order at CAP_MS after the first when the Host never goes quiet', () => {
    const { send, seen, clock } = setup(['a:1', 'b:1', 'c:1']);
    // None of them is the order on screen, so the move stays pending.
    const orders = [['b', 'c', 'a'], ['c', 'a', 'b'], ['b', 'a', 'c'], ['c', 'b', 'a']];
    const sendOrder = (at: number) => send('h', orders[at % 4]!.map((id) => `${id}:1`));
    // A new order every 300 ms: the settle time never runs out, so only the cap shows one.
    for (let at = 0; at < 7; at += 1) {
      sendOrder(at);
      if (clock.now() < CAP_MS) expect(seen('h', 'b:1', 'c:1', 'a:1')).toBe('a1 b1 c1');
      clock.advance(300);
    }
    expect(clock.now()).toBeGreaterThanOrEqual(CAP_MS);
    // The newest order, from 1800 ms, shows at 2000 ms.
    expect(seen('h', 'b:1', 'a:1', 'c:1')).toBe('b1 a1 c1');
  });

  it('judges a move over all Hosts: rows that one Host adds push the Hosts below it down', () => {
    const { send, seen, clock } = setup(undefined, { one: ['a:1'], two: ['x:1'] });
    send('one', ['a:1', 'b:1']);
    expect(seen('one', 'a:1', 'b:1')).toBe('a1');
    clock.advance(SETTLE_MS);
    expect(seen('one', 'a:1', 'b:1')).toBe('a1 b1');
  });

  it('shows rows added after the last row of the last Host at once', () => {
    const { send, seen } = setup(undefined, { one: ['a:1'], two: ['x:1'] });
    send('two', ['x:1', 'y:1']);
    expect(seen('two', 'x:1', 'y:1')).toBe('x1 y1');
  });

  it('counts a row whose height changed as moving', () => {
    const { send, seen, clock } = setup();
    send('h', ['a:2:t', 'b:2']);
    // The row keeps the line count it had, and its old content, until the order moves.
    expect(seen('h', 'a:2:t', 'b:2')).toBe('a1 b2');
    clock.advance(SETTLE_MS);
    expect(seen('h', 'a:2:t', 'b:2')).toBe('a2/t b2');
  });

  it('gives the first rows of a Host no special case: they wait when they push rows below them, and not when they are the last', () => {
    const { send, seen, hold, clock } = setup(undefined, { one: ['a:1'], two: ['x:1'], three: [] });
    send('three', ['q:1']);
    expect(seen('three', 'q:1')).toBe('q1');

    // A first answer that pushes the Hosts below it down waits like any move.
    send('one', ['a:1', 'b:1']);
    expect(seen('one', 'a:1', 'b:1')).toBe('a1');
    clock.advance(SETTLE_MS);
    expect(seen('one', 'a:1', 'b:1')).toBe('a1 b1');

    // A finger holds even the rows that move nothing.
    hold.touching(true);
    send('three', ['q:1', 'r:1']);
    expect(seen('three', 'q:1', 'r:1')).toBe('q1');
    hold.touching(false);
    expect(seen('three', 'q:1', 'r:1')).toBe('q1 r1');
  });

  it("shows the user's own change at once, under a finger too, and only for its Host", () => {
    const { send, seen, hold } = setup(undefined, { one: ['a:1', 'b:1'], two: ['x:1', 'y:1'] });
    hold.touching(true);
    send('two', ['y:1', 'x:1']);
    send('one', ['b:1', 'a:1'], 'own');
    expect(seen('one', 'b:1', 'a:1')).toBe('b1 a1');
    expect(seen('two', 'y:1', 'x:1')).toBe('x1 y1');
  });

  it('shows the first report of a new owner at once, and the old owner cannot take the Host out', () => {
    const { hold, send } = setup();
    send('h', ['b:1', 'a:1']);
    const next = {};
    hold.report('h', next, rows('b:1', 'a:1'), 'host');
    expect(show(hold.view('h', next, rows('b:1', 'a:1')))).toBe('b1 a1');
    hold.leave('h', owner);
    expect(show(hold.view('h', next, rows('a:1')))).toBe('b1 a1');
  });

  it('tells its listeners when the order on screen changes, and leaves no timer behind once stopped', () => {
    const { hold, send, clock } = setup();
    const heard = jest.fn();
    hold.subscribe(heard);
    send('h', ['a:2', 'b:2']);
    expect(heard).not.toHaveBeenCalled();
    send('h', ['b:2', 'a:2']);
    clock.advance(SETTLE_MS);
    expect(heard).toHaveBeenCalledTimes(1);

    send('h', ['a:2', 'b:2']);
    hold.stop();
    expect(clock.pending()).toBe(0);
  });
});
