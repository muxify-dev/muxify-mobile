import { createTestClock } from '@/lib/test-clock';

import { viewportProbe } from './viewport-probe';

import { CAP_MS, holdOrder, OWN_PUSH_MS, movesRows, rowHold, SETTLE_MS, type Arrival, type RowHold } from './touch-hold';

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
  const owner = 'board';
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
    const { send, hold } = setup();
    send('h', ['a:2', 'b:2']);
    expect(show(hold.view('h', owner, rows('a:2', 'b:2')))).toBe('a2 b2');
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

  it("shows the user's own change at once when no finger is down, and only for its Host", () => {
    const { send, seen, hold } = setup(undefined, { one: ['a:1', 'b:1'], two: ['x:1', 'y:1'] });
    send('two', ['y:1', 'x:1']);
    send('one', ['b:1', 'a:1'], 'own');
    expect(seen('one', 'b:1', 'a:1')).toBe('b1 a1');
    expect(seen('two', 'y:1', 'x:1')).toBe('x1 y1');
    hold.touching(false);
  });

  it("holds the user's own change under a finger like a Host's move, and shows it at the lift (probe C)", () => {
    const { send, seen, hold, clock } = setup(undefined, { one: ['a:1', 'b:1'], two: ['x:1', 'y:1'] });
    hold.touching(true);
    // Another finger's tap opens a row of Host one, while an unrelated insert above has also arrived.
    send('one', ['n:1', 'a:1', 'b:1']);
    send('one', ['n:1', 'a:2', 'b:1'], 'own');
    expect(seen('one', 'n:1', 'a:2', 'b:1')).toBe('a2 b1');
    hold.touching(false);
    clock.advance(SETTLE_MS);
    expect(seen('one', 'n:1', 'a:2', 'b:1')).toBe('n1 a2 b1');
  });

  it('shows the first report of a new scope at once, and keeps the order for two sections of one scope', () => {
    const { hold, send } = setup();
    send('h', ['b:1', 'a:1']);
    expect(show(hold.view('h', 'board', rows('b:1', 'a:1')))).toBe('a1 b1');
    // The other view begins: its rows show as they are, a finger or not.
    hold.touching(true);
    hold.report('h', 'sessions', rows('b:1', 'a:1'), 'host');
    expect(show(hold.view('h', 'sessions', rows('b:1', 'a:1')))).toBe('b1 a1');

    // Then the view of one slot is drawn by another slot, with rows that are equal but new: the order that is held stays.
    hold.report('h', 'sessions', rows('a:1', 'b:1'), 'host');
    hold.report('h', 'sessions', rows('a:1', 'b:1'), 'host');
    expect(show(hold.view('h', 'sessions', rows('a:1', 'b:1')))).toBe('b1 a1');
  });

  it('keeps the held order when a second slot of the same view takes over, with no touch ending', () => {
    const { hold } = setup();
    hold.report('h', 'board', rows('a:1', 'b:1'), 'host');
    hold.touching(true);
    hold.report('h', 'board', rows('b:1', 'a:1'), 'host');
    // The slot that took over reports rows that are the same as the newest ones.
    hold.report('h', 'board', rows('b:1', 'a:1'), 'host');
    expect(show(hold.view('h', 'board', rows('b:1', 'a:1')))).toBe('a1 b1');
    hold.touching(false);
    expect(show(hold.view('h', 'board', rows('b:1', 'a:1')))).toBe('a1 b1');
  });

  it('forgets a Host that is no longer in the order of Hosts', () => {
    const { hold, clock } = setup(undefined, { one: ['a:1'], two: ['x:1'] });
    hold.order(['one']);
    hold.order(['one', 'two']);
    hold.report('two', owner, rows('x:1', 'y:1'), 'host');
    clock.advance(0);
    expect(show(hold.view('two', owner, rows('x:1', 'y:1')))).toBe('x1 y1');
  });

  it('adopts the newest rows of one Host at once for the answer of a write of the user when no finger is down, and only when something waits', () => {
    const { hold, send, seen, clock } = setup(undefined, { one: ['a:1', 'b:1'], two: ['x:1', 'y:1'] });
    send('one', ['b:1', 'a:1']);
    send('two', ['y:1', 'x:1']);
    hold.adopt('one');
    expect(seen('one', 'b:1', 'a:1')).toBe('b1 a1');
    expect(seen('two', 'y:1', 'x:1')).toBe('x1 y1');
    const heard = jest.fn();
    hold.subscribe(heard);
    hold.adopt('one');
    expect(heard).not.toHaveBeenCalled();
    // A Listing that comes long after the answer is held again.
    clock.advance(OWN_PUSH_MS);
    send('one', ['a:1', 'b:1']);
    expect(seen('one', 'a:1', 'b:1')).toBe('b1 a1');
  });

  it("does not show an unrelated insert above the finger at a write's answer (probe B1)", () => {
    const { hold, send, seen, clock } = setup(undefined, { one: ['a:1', 'b:1'] });
    hold.touching(true);
    // The write's result changes b, and a row also came in above, from another source.
    send('one', ['n:1', 'a:1', 'b:2']);
    hold.adopt('one');
    expect(seen('one', 'n:1', 'a:1', 'b:2')).toBe('a1 b2');
    hold.touching(false);
    clock.advance(SETTLE_MS);
    expect(seen('one', 'n:1', 'a:1', 'b:2')).toBe('n1 a1 b2');
  });

  it("does not show an unrelated held reorder at the answer of a write that pushed nothing (probe B2)", () => {
    const { hold, send, seen, clock } = setup(undefined, { one: ['a:1', 'b:1'] });
    hold.touching(true);
    send('one', ['b:1', 'a:1']);
    hold.adopt('one');
    expect(seen('one', 'b:1', 'a:1')).toBe('a1 b1');
    hold.touching(false);
    clock.advance(SETTLE_MS);
    expect(seen('one', 'b:1', 'a:1')).toBe('b1 a1');
  });

  it('says when a move starts to wait and when it shows, and how long it waited', () => {
    const lines: string[] = [];
    const clock = createTestClock();
    const hold = rowHold<Row>(clock, refresh, (text) => lines.push(text));
    hold.order(['h']);
    hold.report('h', owner, rows('a:1', 'b:1'), 'host');
    hold.report('h', owner, rows('b:1', 'a:1'), 'host');
    expect(lines).toEqual(['Touch hold: a move of rows waits (500 ms settle)']);
    clock.advance(SETTLE_MS);
    expect(lines).toEqual(['Touch hold: a move of rows waits (500 ms settle)', 'Touch hold: the move shows after 500 ms (settled)']);

    lines.length = 0;
    hold.touching(true);
    hold.report('h', owner, rows('a:1', 'b:1'), 'host');
    clock.advance(1200);
    hold.touching(false);
    expect(lines).toEqual(['Touch hold: a move of rows waits (a finger is down)', 'Touch hold: the move shows after 1200 ms (settled)']);
  });

  it('tells its listeners when the order on screen changes, and leaves no timer behind once stopped', () => {
    const { hold, send, clock } = setup();
    const heard = jest.fn();
    hold.subscribe(heard);
    // A change of content is drawn at once, so it is told; the same rows again are no change.
    send('h', ['a:2', 'b:2']);
    expect(heard).toHaveBeenCalledTimes(1);
    send('h', ['b:2', 'a:2']);
    expect(heard).toHaveBeenCalledTimes(2);
    clock.advance(SETTLE_MS);
    expect(heard).toHaveBeenCalledTimes(3);

    send('h', ['a:2', 'b:2']);
    hold.stop();
    expect(clock.pending()).toBe(0);
  });
});

describe('rowHold order wait', () => {
  const owner = 'board';
  const describeRow = (each: Row) => ({ host: each.id === 'title' ? null : 'h' });
  function setup(first: readonly string[], onScreen: readonly string[]) {
    const clock = createTestClock();
    const lines: string[] = [];
    const viewport = {
      onScreen: new Set(onScreen) as ReadonlySet<string> | null,
      asked: 0,
      probe(done: (ids: ReadonlySet<string> | null) => void) {
        viewport.asked += 1;
        done(viewport.onScreen);
      },
      frame: () => {},
      container: () => false,
      cancel: () => {},
      probing: () => false,
      subscribe: () => () => {},
    };
    const hold: RowHold<Row> = rowHold<Row>(clock, refresh, (text) => lines.push(text), { describe: describeRow, viewport });
    hold.order(['h']);
    hold.report('h', owner, rows(...first), 'host');
    const send = (list: readonly string[], arrival: Arrival = 'host') => hold.report('h', owner, rows(...list), arrival);
    const drawn = (...list: string[]) => show(hold.view('h', owner, rows(...list)));
    return { clock, hold, lines, send, drawn, viewport };
  }

  it('keeps a move of a row on screen behind Show, however long it waits', () => {
    const { send, drawn, hold, clock, lines } = setup(['a:1', 'b:1', 'c:1'], ['a', 'b', 'c']);
    send(['c:1', 'a:1', 'b:1']);
    clock.advance(10 * CAP_MS);
    expect(drawn('c:1', 'a:1', 'b:1')).toBe('a1 b1 c1');
    expect(hold.waiting()).toEqual({ hosts: ['h'], count: 1 });
    expect(lines).toEqual(['Touch hold: a move of rows waits (500 ms settle)', 'Touch hold: 3 rows are on screen (0 ms)', 'Touch hold: 1 change of h wait behind Show']);
    hold.show();
    expect(drawn('c:1', 'a:1', 'b:1')).toBe('c1 a1 b1');
    expect(hold.waiting()).toBeNull();
    expect(lines[3]).toBe('Touch hold: the move shows after 20000 ms (Show)');
  });

  it('applies a move whose rows on screen are still asked when Show is asked, as a pull does', () => {
    const { send, drawn, hold, viewport } = setup(['a:1', 'b:1', 'c:1'], ['a', 'b', 'c']);
    viewport.probe = () => {};
    send(['c:1', 'a:1', 'b:1']);
    expect(hold.waiting()).toBeNull();
    expect(drawn('c:1', 'a:1', 'b:1')).toBe('a1 b1 c1');
    hold.show();
    expect(drawn('c:1', 'a:1', 'b:1')).toBe('c1 a1 b1');
  });

  it('shows the content of a waiting row at once: a mark never waits', () => {
    const { send, drawn, hold } = setup(['a:1', 'b:1'], ['a', 'b']);
    send(['b:1', 'a:1']);
    send(['b:2', 'a:2']);
    expect(drawn('b:2', 'a:2')).toBe('a2 b2');
    expect(hold.waiting()).not.toBeNull();
  });

  it('applies a reorder of rows off screen after the settle time, with no wait', () => {
    const { send, drawn, hold, clock } = setup(['a:1', 'b:1', 'c:1', 'd:1'], ['a', 'b']);
    send(['a:1', 'b:1', 'd:1', 'c:1']);
    expect(hold.waiting()).toBeNull();
    expect(drawn('a:1', 'b:1', 'd:1', 'c:1')).toBe('a1 b1 c1 d1');
    clock.advance(SETTLE_MS);
    expect(drawn('a:1', 'b:1', 'd:1', 'c:1')).toBe('a1 b1 d1 c1');
  });

  it('asks for the rows on screen again when a touch ends, and applies a waiting change that no longer moves them', () => {
    const { send, drawn, hold, clock, viewport } = setup(['a:1', 'b:1', 'c:1', 'd:1'], ['a', 'b']);
    send(['b:1', 'a:1', 'c:1', 'd:1']);
    expect(hold.waiting()).not.toBeNull();
    expect(viewport.asked).toBe(1);
    hold.touching(true);
    viewport.onScreen = new Set(['c', 'd']);
    hold.touching(false);
    expect(viewport.asked).toBe(2);
    expect(hold.waiting()).toBeNull();
    clock.advance(SETTLE_MS);
    expect(drawn('b:1', 'a:1', 'c:1', 'd:1')).toBe('b1 a1 c1 d1');
  });

  it('asks once for a change that stays, however many marks come after it', () => {
    const { send, viewport } = setup(['a:1', 'b:1'], ['a', 'b']);
    send(['b:1', 'a:1']);
    send(['b:2', 'a:1']);
    send(['b:3', 'a:3']);
    expect(viewport.asked).toBe(1);
  });

  it('asks once for changes that come one after the other while the list stands still', () => {
    const { send, drawn, hold, viewport } = setup(['a:1', 'b:1', 'c:1'], ['b', 'c']);
    send(['x:1', 'a:1', 'b:1', 'c:1']);
    send(['x:1', 'y:1', 'a:1', 'b:1', 'c:1']);
    expect(viewport.asked).toBe(1);
    expect(hold.waiting()).toEqual({ hosts: ['h'], count: 2 });
    expect(drawn('x:1', 'y:1', 'a:1', 'b:1', 'c:1')).toBe('a1 b1 c1');
  });

  it('shows a change when no row answered, and asks again for the next one', () => {
    const { send, drawn, hold, clock, viewport } = setup(['a:1', 'b:1', 'c:1'], ['a', 'b', 'c']);
    const { onScreen } = viewport;
    viewport.onScreen = null;
    send(['b:1', 'a:1', 'c:1']);
    clock.advance(SETTLE_MS);
    expect(viewport.asked).toBe(1);
    expect(drawn('b:1', 'a:1', 'c:1')).toBe('b1 a1 c1');
    viewport.onScreen = onScreen;
    send(['c:1', 'b:1', 'a:1']);
    expect(viewport.asked).toBe(2);
    expect(hold.waiting()).not.toBeNull();
  });

  it('does not ask for a change that no card makes', () => {
    const { send, viewport } = setup(['a:1', 'b:1'], ['a', 'b']);
    send(['a:2', 'b:2']);
    expect(viewport.asked).toBe(0);
  });

  it('applies the user\'s own change at once, with the waiting ones in its Host', () => {
    const { send, drawn, hold } = setup(['a:1', 'b:1'], ['a', 'b']);
    send(['b:1', 'a:1']);
    send(['a:1', 'b:1', 'c:1'], 'own');
    expect(drawn('a:1', 'b:1', 'c:1')).toBe('a1 b1 c1');
    expect(hold.waiting()).toBeNull();
  });

  it('does not wait for a finger that is down, and decides at the lift', () => {
    const { send, drawn, hold } = setup(['a:1', 'b:1'], ['a', 'b']);
    hold.touching(true);
    send(['b:1', 'a:1']);
    expect(hold.waiting()).toBeNull();
    hold.touching(false);
    expect(hold.waiting()).toEqual({ hosts: ['h'], count: 1 });
    expect(drawn('b:1', 'a:1')).toBe('a1 b1');
  });

  it('applies changes at once while Home is away, and the waiting ones when it goes away', () => {
    const { send, drawn, hold } = setup(['a:1', 'b:1'], ['a', 'b']);
    send(['b:1', 'a:1']);
    hold.away(true);
    expect(hold.waiting()).toBeNull();
    expect(drawn('b:1', 'a:1')).toBe('b1 a1');
    send(['a:1', 'b:1']);
    expect(drawn('a:1', 'b:1')).toBe('a1 b1');
    hold.away(false);
    send(['b:1', 'a:1']);
    expect(hold.waiting()).not.toBeNull();
  });

  it('forgets the rows of a view that is left, so a return draws the newest', () => {
    const { send, drawn, hold, lines } = setup(['a:1', 'b:1'], ['a', 'b']);
    send(['b:1', 'a:1']);
    hold.leave(owner);
    expect(hold.waiting()).toBeNull();
    expect(drawn('b:1', 'a:1')).toBe('b1 a1');
    expect(lines).toContain('Touch hold: the view was left, the waiting changes are gone');
  });

  it('shows at once the Listing that follows the answer to a write of the user, within OWN_PUSH_MS', () => {
    const { send, drawn, hold, clock } = setup(['a:1', 'b:1', 'c:1'], ['a', 'b', 'c']);
    hold.adopt('h');
    send(['c:1', 'a:1', 'b:1']);
    expect(hold.waiting()).toBeNull();
    expect(drawn('c:1', 'a:1', 'b:1')).toBe('c1 a1 b1');
    clock.advance(OWN_PUSH_MS);
    send(['a:1', 'b:1', 'c:1']);
    clock.advance(SETTLE_MS);
    expect(hold.waiting()).toEqual({ hosts: ['h'], count: 1 });
  });

  it('asks the rows on screen again after a scroll that the app made, and shows what is then off screen', () => {
    const { send, drawn, hold, clock, viewport } = setup(['a:1', 'b:1', 'c:1'], ['b', 'c']);
    send(['a:1', 'c:1', 'b:1']);
    clock.advance(SETTLE_MS);
    expect(viewport.asked).toBe(1);
    expect(hold.waiting()).toEqual({ hosts: ['h'], count: 1 });
    viewport.onScreen = new Set(['a']);
    hold.scrolled();
    expect(viewport.asked).toBe(2);
    clock.advance(SETTLE_MS);
    expect(hold.waiting()).toBeNull();
    expect(drawn('a:1', 'c:1', 'b:1')).toBe('a1 c1 b1');
  });
});

describe('rowHold of one list over Hosts', () => {
  const owner = 'board';
  type Units = ReadonlyMap<string, readonly string[]>;
  /** A card "a1" belongs to Host "a"; a title is no Host's. */
  const describeRow = (each: Row) => ({ host: each.id === 'title' ? null : each.id[0]! });
  const plain = (units: Units) => [...units.values()].flat().map((id) => row(`${id}:`));
  const withTitle = (units: Units) => [row('title:'), ...plain(units)];
  const units = (a: readonly string[], b: readonly string[]): Units => new Map([['a', a], ['b', b]]);

  function setup(a: readonly string[], b: readonly string[]) {
    const clock = createTestClock();
    const lines: string[] = [];
    const viewport = viewportProbe(clock);
    viewport.container({ y: 0, height: 1000 });
    const hold = rowHold<Row>(clock, refresh, (text) => lines.push(text), { describe: describeRow, viewport });
    // Every row asks for its frame while a probe runs: all of them are on screen.
    const everyRowIsOnScreen = () => {
      if (viewport.probing()) for (const id of [...a, ...b, 'a1', 'a2', 'b1', 'b2', 'a3', 'b3']) viewport.frame(id, { y: 0, height: 10 });
    };
    viewport.subscribe(everyRowIsOnScreen);
    hold.order([owner]);
    hold.reportList(owner, owner, units(a, b), plain, 'host');
    const send = (nextA: readonly string[], nextB: readonly string[], build: (listed: Units) => readonly Row[] = plain, arrival: Arrival = 'host') => {
      hold.reportList(owner, owner, units(nextA, nextB), build, arrival);
      clock.advance(SETTLE_MS + 100);
    };
    const drawn = () => hold.view(owner, owner, []).map((each) => each.id).join(' ');
    return { clock, hold, lines, send, drawn };
  }

  it('shows the Listing after a write to Host a at once, and the reorder of Host b in the same 3 s waits', () => {
    const { send, drawn, hold } = setup(['a1', 'a2'], ['b1', 'b2']);
    hold.adopt('a');
    send(['a2', 'a1'], ['b2', 'b1']);
    expect(drawn()).toBe('a2 a1 b1 b2');
    expect(hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
  });

  it('adopts the own change of Host a without the changes that Host b has waiting', () => {
    const { send, drawn, hold, clock } = setup(['a1', 'a2'], ['b1', 'b2']);
    send(['a1', 'a2'], ['b2', 'b1']);
    expect(hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    send(['a2', 'a1'], ['b2', 'b1']);
    expect(hold.waiting()).toEqual({ hosts: ['a', 'b'], count: 2 });
    hold.adopt('a');
    expect(drawn()).toBe('a2 a1 b1 b2');
    clock.advance(SETTLE_MS);
    expect(hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
  });

  it('adopts a refresh of Host a only', () => {
    const { send, drawn, hold, clock } = setup(['a1', 'a2'], ['b1', 'b2']);
    send(['a2', 'a1'], ['b2', 'b1']);
    hold.refreshed('a');
    expect(drawn()).toBe('a2 a1 b1 b2');
    clock.advance(SETTLE_MS);
    expect(hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
  });

  it('holds a refresh under a finger and shows it at the lift, behind no pill', () => {
    const { send, drawn, hold, clock } = setup(['a1', 'a2'], ['b1', 'b2']);
    hold.touching(true);
    send(['a2', 'a1'], ['b1', 'b2']);
    hold.refreshed('a');
    expect(drawn()).toBe('a1 a2 b1 b2');
    hold.touching(false);
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('a2 a1 b1 b2');
    expect(hold.waiting()).toBeNull();
  });

  it('shows at the lift an own change that came under the finger, with no pill', () => {
    const { send, drawn, hold, clock } = setup(['a1', 'a2'], ['b1', 'b2']);
    hold.touching(true);
    send(['a1', 'a2'], ['b1', 'b2'], withTitle, 'own');
    expect(drawn()).toBe('a1 a2 b1 b2');
    hold.touching(false);
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('title a1 a2 b1 b2');
    expect(hold.waiting()).toBeNull();
  });

  it('shows a Host that the hold has not seen at once, and drops a Host that is gone at once', () => {
    const { clock, hold, drawn } = setup(['a1'], ['b1']);
    hold.reportList(owner, owner, new Map([['a', ['a1']], ['b', ['b1']], ['c', ['c1']]]), plain, 'host');
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('a1 b1 c1');
    hold.reportList(owner, owner, new Map([['a', ['a1']]]), plain, 'host');
    expect(drawn()).toBe('a1');
  });

  it('shows a Host that the hold has not seen at the lift when a finger is down, not under it', () => {
    const { clock, hold, drawn } = setup(['a1'], ['b1']);
    hold.touching(true);
    hold.reportList(owner, owner, new Map([['a', ['a1']], ['b', ['b1']], ['c', ['c1']]]), plain, 'host');
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('a1 b1');
    hold.touching(false);
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('a1 b1 c1');
  });

  it('shows a Host that the hold has not seen at the lift when a finger is down, not under it, also when its arrival is an own one', () => {
    const { clock, hold, drawn } = setup(['a1'], ['b1']);
    hold.touching(true);
    hold.reportList(owner, owner, new Map([['a', ['a1']], ['b', ['b1']], ['c', ['c1']]]), plain, 'own');
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('a1 b1');
    hold.touching(false);
    clock.advance(SETTLE_MS + 100);
    expect(drawn()).toBe('a1 b1 c1');
  });

  it('leaves no timer and no answer after stop, while a probe runs', () => {
    const { clock, hold, lines } = setup(['a1', 'a2'], ['b1', 'b2']);
    hold.reportList(owner, owner, units(['a1', 'a2'], ['b2', 'b1']), plain, 'host');
    clock.advance(40);
    expect(clock.pending()).toBeGreaterThan(0);
    hold.stop();
    expect(clock.pending()).toBe(0);
    clock.advance(10_000);
    expect(hold.waiting()).toBeNull();
    expect(lines.filter((line) => line.includes('on screen'))).toEqual([]);
  });
});
