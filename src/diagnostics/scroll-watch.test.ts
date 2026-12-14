import { createTestClock } from '@/lib/test-clock';

import { createLog } from './log';
import { createScrollLog } from './scroll-log';
import { createScrollWatch } from './scroll-watch';

function setup(on = true) {
  const clock = createTestClock(1000);
  const book = createLog({ clock });
  const sink = createScrollLog(book);
  sink.set(on);
  const watch = createScrollWatch('chat k', sink, clock);
  const lines = () => book.entries().filter((entry) => entry.tag === 'scroll' && entry.text !== 'scroll logging on').map((entry) => entry.text);
  return { clock, watch, lines, sink };
}

const at = (offset: number, content = 5120) => ({ offset, content, viewport: 640 });

describe('the scroll watch', () => {
  it('records nothing while the sink is off', () => {
    const { watch, lines } = setup(false);

    watch.mounted(1210);
    watch.scrolled(at(1210));
    watch.scrolled(at(866));
    watch.rows(['a', 'b']);
    watch.programmatic('new pill');

    expect(lines()).toEqual([]);
  });

  it('says a step with no finger down as a jump, with its numbers', () => {
    const { watch, lines } = setup();
    watch.mounted(1210);
    watch.scrolled({ offset: 1210, content: 4776, viewport: 640 });

    watch.scrolled({ offset: 866, content: 5120, viewport: 640 });

    expect(lines().at(-1)).toBe(
      'chat k jump 1210 → 866 (-344) · content 5120 (+344) · viewport 640 · no drag · cause: no cause seen',
    );
  });

  it('does not say a small step, or a big one while a finger moves the list', () => {
    const { watch, lines } = setup();
    watch.mounted(1000);
    watch.scrolled(at(1010));
    watch.dragBegin(1010);
    watch.scrolled(at(600));
    watch.dragEnd(600, 0);

    expect(lines().some((line) => line.includes('jump'))).toBe(false);
  });

  it('keeps a fling after the finger left from being a jump', () => {
    const { watch, lines } = setup();
    watch.mounted(1000);
    watch.dragBegin(1000);
    watch.dragEnd(1000, 2);
    watch.momentumBegin(1000);
    watch.scrolled(at(700));
    watch.momentumEnd(700);
    watch.scrolled(at(300));

    expect(lines().filter((line) => line.includes('jump'))).toHaveLength(1);
  });

  it('does not take a drag end for a fling until the list says momentum began', () => {
    const { watch, lines } = setup();
    watch.mounted(1000);
    watch.dragBegin(1000);
    watch.dragEnd(1000, 2);
    watch.scrolled(at(700));

    expect(lines().at(-1)).toContain('jump 1000 → 700');
    expect(lines()).toContain('chat k drag end at 1000, velocity 2.00');
  });

  it('says scroll end, not momentum end, after a programmatic scroll', () => {
    const { watch, lines } = setup();
    watch.mounted(0);
    watch.momentumEnd(0);
    watch.dragBegin(0);
    watch.dragEnd(10, 2);
    watch.momentumBegin(10);
    watch.momentumEnd(300);

    expect(lines().filter((line) => line.includes(' end at '))).toEqual([
      'chat k scroll end at 0',
      'chat k drag end at 10, velocity 2.00',
      'chat k momentum end at 300',
    ]);
  });

  it('follows the rows while the sink is off, so the first line after on is a real diff', () => {
    const { clock, watch, lines, sink } = setup(false);
    watch.rows(['n1', 'n0']);
    watch.visible(['n1', 'n0']);
    sink.set(true);

    watch.rows(['n2', 'n1', 'n0']);
    expect(lines().at(-1)).toBe('chat k rows 2 → 3 · added 1 (newer 1, inside 0, older 0): n2');

    sink.set(false);
    watch.rows(['n3', 'n2', 'n1', 'n0']);
    sink.set(true);
    watch.rows(['n4', 'n3', 'n2', 'n1', 'n0']);
    expect(lines().at(-1)).toBe('chat k rows 4 → 5 · added 1 (newer 1, inside 0, older 0): n4');
    clock.advance(1);
  });

  it('follows row heights while the sink is off', () => {
    const { watch, lines, sink } = setup(false);
    watch.rows(['n2', 'n1', 'n0']);
    watch.visible(['n2', 'n1']);
    watch.rowHeight('n0', 100);
    sink.set(true);

    watch.rowHeight('n0', 180);

    expect(lines().at(-1)).toBe('chat k row n0 above the view measured again 100 → 180');
  });

  it('keeps one drag of a hundred events to a few lines', () => {
    const { clock, watch, lines } = setup();
    watch.mounted(0);
    watch.dragBegin(0);
    for (let i = 1; i <= 100; i += 1) {
      clock.advance(32);
      watch.scrolled(at(i * 30));
    }
    watch.dragEnd(3000, 0);

    expect(lines().length).toBeLessThanOrEqual(8);
  });

  it('names who asked for a scroll in the next jump, and only while it is near', () => {
    const { clock, watch, lines } = setup();
    watch.mounted(1210);
    watch.programmatic('new pill');
    clock.advance(120);
    watch.scrolled(at(1000));
    expect(lines().at(-1)).toContain('cause: programmatic new pill 120 ms ago');

    clock.advance(5000);
    watch.scrolled(at(600));
    expect(lines().at(-1)).toContain('cause: no cause seen');
  });

  it('joins the content changes of half a second into one line with the net change', () => {
    const { clock, watch, lines } = setup();
    watch.content(1000);
    for (const height of [1100, 1200, 1300]) {
      clock.advance(100);
      watch.content(height);
    }
    clock.advance(500);

    expect(lines()).toEqual(['chat k content 1000', 'chat k content 1300 (+300)']);
  });

  it('says a list that kept none of its keys', () => {
    const { watch, lines } = setup();
    watch.rows(['a', 'b']);

    watch.rows(['x', 'y', 'z']);

    expect(lines().at(-1)).toBe('chat k rows re-keyed: none of 2 keys kept, now 3');
  });

  it('says a row above the view that measures again, and no other', () => {
    const { watch, lines } = setup();
    watch.rows(['n2', 'n1', 'n0']);
    watch.visible(['n2', 'n1']);
    watch.rowHeight('n0', 100);
    watch.rowHeight('n2', 100);
    const before = lines().length;

    watch.rowHeight('n2', 160);
    expect(lines()).toHaveLength(before);

    watch.rowHeight('n0', 180);
    expect(lines().at(-1)).toBe('chat k row n0 above the view measured again 100 → 180');
  });

  it('says the keyboard and the viewport when they change', () => {
    const { watch, lines } = setup();

    watch.keyboard(336);
    watch.keyboard(336);
    watch.keyboard(null);
    watch.viewport(640);

    expect(lines()).toEqual(['chat k keyboard shown 336', 'chat k keyboard hidden', 'chat k viewport 640 (was 0)']);
  });

  it('names a held Anchor Row as the cause of the step it made', () => {
    const { watch, lines } = setup();
    watch.mounted(0);
    watch.bottom(false);
    watch.scrolled({ offset: 1200, content: 4000, viewport: 640 });

    watch.anchorHeld('entry 7', 344);
    watch.scrolled({ offset: 1544, content: 4344, viewport: 640 });

    expect(lines().slice(-2)).toEqual([
      'chat k anchorHeld entry 7 +344',
      'chat k jump 1200 → 1544 (+344) · content 4344 (+344) · viewport 640 · no drag · cause: anchorHeld entry 7 (+344)',
    ]);
  });

  it('names the bottom as the cause when the list follows a new row or a shorter frame', () => {
    const { watch, lines } = setup();
    watch.mounted(0);
    watch.scrolled({ offset: 3360, content: 4000, viewport: 640 });

    watch.scrolled({ offset: 3660, content: 4000, viewport: 340 });

    expect(lines().at(-1)).toBe(
      'chat k jump 3360 → 3660 (+300) · content 4000 (+0) · viewport 340 · no drag · cause: at the bottom (content +0, viewport -300)',
    );
  });

  it('says a step that nothing explains, also when the content grew by as much', () => {
    const { watch, lines } = setup();
    watch.mounted(0);
    watch.bottom(false);
    watch.scrolled({ offset: 1200, content: 4000, viewport: 640 });

    watch.scrolled({ offset: 1544, content: 4344, viewport: 640 });

    expect(lines().at(-1)).toBe('chat k jump 1200 → 1544 (+344) · content 4344 (+344) · viewport 640 · no drag · cause: no cause seen');
  });

  it('says when the list leaves the bottom, and that the Anchor Row holds then', () => {
    const { watch, lines } = setup();
    watch.mounted(0);
    watch.scrolled({ offset: 700, content: 4000, viewport: 640 });

    watch.bottom(false);
    watch.rows(['b', 'a']);
    watch.rows(['c', 'b', 'a']);

    expect(lines()).toContain('chat k left the bottom at 700');
    expect(lines().at(-1)).toBe('chat k rows 2 → 3 · added 1 (newer 0, inside 1, older 0): c · anchorHeld: the Anchor Row stays still');
  });
});
