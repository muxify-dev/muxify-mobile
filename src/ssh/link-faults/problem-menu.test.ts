import { createTestClock } from '@/lib/test-clock';
import { defaults } from './catalogue';
import { createLinkFaults } from './link-faults';
import { problemMenu } from './problem-menu';

function setup() {
  let text: string | null = null;
  const log = jest.fn();
  const launch = (now: number) => {
    const clock = createTestClock(now);
    const faults = createLinkFaults(clock);
    const menu = problemMenu(faults, clock);
    menu.load({ read: () => text, write: next => { text = next; } }, log);
    return { clock, menu, faults };
  };
  return { launch, log, read: () => text, replace: (value: string) => { text = value; } };
}

it('restores a Test with the original deadline and remembers settings after it ends', () => {
  const { launch, log } = setup();
  const { menu } = launch(100);
  menu.change('home.slow', { waitMs: 6000, endsAfterMs: 30000, host: 'dev' });
  menu.start('home.slow');
  expect(log).toHaveBeenCalledWith('link fault: home.slow on');
  const next = launch(20000);
  expect(next.faults.tests()).toMatchObject([{ started: 100, ends: 30100, settings: { host: 'dev', waitMs: 6000 } }]);
  next.clock.advance(10100);
  expect(next.menu.snapshot().active).toEqual([]);
  expect(launch(30101).menu.settings('home.slow').waitMs).toBe(6000);
  next.menu.reset();
  expect(next.menu.snapshot().canReset).toBe(false);
  expect(launch(31000).menu.settings('home.slow')).toEqual(defaults('home.slow'));
});

it('stops every menu Test on Home without losing the choice of settings', () => {
  const { launch } = setup();
  const { menu, faults } = launch(0);
  menu.change('connection.drops', { downMs: 'until-end' });
  menu.start('connection.drops');
  menu.start('terminal.stops');
  expect(menu.snapshot().active).toHaveLength(2);
  menu.stopAll();
  expect(faults.tests()).toEqual([]);
  expect(menu.snapshot().canReset).toBe(true);
  expect(launch(500).menu.settings('connection.drops').downMs).toBe('until-end');
});

it('never saves or shows sandbox commands in Diagnostics or Home', () => {
  const { launch, read } = setup();
  const { faults, menu } = launch(0);
  faults.start('home.stops', {}, 'sandbox');
  expect(menu.snapshot()).toMatchObject({ active: [], canReset: false });
  expect(read()).toBeNull();
  menu.start('chat.stops');
  menu.reset();
  expect(faults.tests().map(t => t.id)).toEqual(['home.stops']);
});

it('does not rearm a consumed Say and removes expired Tests on launch', () => {
  const { launch, read } = setup();
  const { faults, menu } = launch(0);
  menu.start('chat.answer-lost');
  faults.consume(faults.tests()[0]);
  expect(launch(2000).menu.snapshot().active[0]).toMatchObject({ consumed: true, ends: 25000 });
  expect(launch(25001).faults.tests()).toEqual([]);
  expect(read()).toBeNull();
});

it('rejects broken files, excessive durations and a clock that went back', () => {
  const { launch, replace, read } = setup();
  launch(5000).menu.start('connection.no-answer');
  const saved = read()!;
  expect(launch(100).faults.tests()).toEqual([]);
  for (const bad of ['{', 'null', saved.replace('125000', '9999999')]) {
    replace(bad);
    expect(launch(5100).faults.tests()).toEqual([]);
  }
});

it.each([30000, 120000, 600000])('keeps the original %i ms limit across repeated launches', endsAfterMs => {
  const { launch } = setup();
  const { menu } = launch(500);
  menu.change('terminal.stops', { endsAfterMs });
  menu.start('terminal.stops');
  const end = 500 + endsAfterMs;
  expect(launch(1000).faults.tests()[0].ends).toBe(end);
  const last = launch(end - 1);
  expect(last.faults.tests()).toHaveLength(1);
  last.clock.advance(1);
  expect(last.faults.tests()).toEqual([]);
  expect(launch(end).menu.snapshot().active).toEqual([]);
});

it('takes all Tests off when an active file cannot be read', () => {
  const { launch } = setup();
  const { faults, menu, clock } = launch(0);
  menu.start('connection.silent');
  menu.start('go-to.slow');
  menu.load({ read: () => { throw new Error('unreadable'); }, write: jest.fn() }, jest.fn());
  expect(faults.tests()).toEqual([]);
  expect(clock.pending()).toBe(0);
  expect(menu.snapshot().canReset).toBe(false);
});

it('ends a Test if the clock moves back while the app is in the background', () => {
  const clock = createTestClock(500);
  const faults = createLinkFaults(clock);
  const menu = problemMenu(faults, clock);
  menu.start('connection.drops');
  clock.now = () => 400;
  faults.refresh();
  expect(faults.tests()).toEqual([]);
  expect(menu.snapshot().active).toEqual([]);
});
