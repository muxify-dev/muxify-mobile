import type { Key } from '@/outbox/key-lane';

import { createScreenKeeper, type ScreenOverlay } from './screen-keeper';
import type { TmuxScreen, TmuxScreenEvents } from './tmux-screen';

const text = (value: string): Key => ({ kind: 'text', bytes: Array.from(new TextEncoder().encode(value)), gesture: false });
const SIZE = { cols: 40, rows: 20, statusRows: 1, statusOnTop: false };
const settle = () => jest.advanceTimersByTimeAsync(0);

function phone() {
  let covered = false;
  let taken = true;
  let overlay: ScreenOverlay | null = null;
  let events!: TmuxScreenEvents;
  let opened!: (screen: TmuxScreen) => void;
  const pressed: string[] = [];
  const written: string[] = [];
  const back: Key[] = [];
  const refused: string[] = [];
  const scrolled: number[] = [];
  const screen: TmuxScreen = {
    press: async (key) => { if (taken) pressed.push(key); return taken; },
    stillOpen: async () => taken,
    write: async (bytes) => void written.push(new TextDecoder().decode(bytes)),
    session: async () => 'work',
    resize: jest.fn(),
    close: jest.fn(async () => {}),
  };
  const keeper = createScreenKeeper({
    clock: { now: () => Date.now(), after: (ms, fire) => setTimeout(fire, ms), cancel: (timer) => clearTimeout(timer as NodeJS.Timeout) },
    say: () => {},
    open: (_command, given) => { events = given; return new Promise((resolve) => { opened = resolve; }); },
    inMode: async () => covered,
    scrollMode: async (lines) => void scrolled.push(lines),
    show: (next) => { overlay = next; },
    giveBack: (keys) => void back.push(...keys),
    refuse: (words) => void refused.push(words),
    chose: () => {},
    copied: () => {},
  });
  return {
    keeper, screen, pressed, written, back, refused, scrolled,
    overlay: () => overlay, events: () => events, attach: () => opened(screen),
    cover: (on: boolean) => { covered = on; }, take: (on: boolean) => { taken = on; },
  };
}

describe('createScreenKeeper', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('keeps the Panes in sight until the Surface has what tmux drew', async () => {
    const { keeper, overlay, events, attach } = phone();
    keeper.start('choose-tree');
    events().onSize(SIZE);
    attach();
    events().onOutput(new TextEncoder().encode('one'));
    await settle();
    expect(overlay()?.shown).toBe(false);
    const drawn: string[] = [];
    keeper.surface(overlay()!.id, { write: async (bytes) => void drawn.push(new TextDecoder().decode(bytes)) });
    await settle();
    expect(drawn).toEqual(['one']);
    expect(overlay()?.shown).toBe(true);
  });

  it('shows a popup that draws nothing after a second', async () => {
    const { keeper, overlay, events, attach } = phone();
    keeper.start('display-popup cat');
    events().onSize(SIZE);
    attach();
    keeper.surface(overlay()!.id, { write: async () => {} });
    await jest.advanceTimersByTimeAsync(999);
    expect(overlay()?.shown).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(overlay()?.shown).toBe(true);
  });

  it('types the keys from before the Client was there, one for each character', async () => {
    const { keeper, attach, pressed } = phone();
    keeper.start('command-prompt');
    expect(keeper.type(text('ab'))).toBe(true);
    attach();
    await settle();
    expect(pressed).toEqual(['a', 'b']);
  });

  it('gives the keys back in order when no screen took the first one', async () => {
    const { keeper, attach, take, back, screen, overlay } = phone();
    keeper.start('command-prompt');
    take(false);
    keeper.type(text('a'));
    keeper.type(text('b'));
    attach();
    await settle();
    expect(back).toEqual([text('a'), text('b')]);
    expect(overlay()).toBeNull();
    expect(screen.close).toHaveBeenCalled();
    expect(keeper.type(text('c'))).toBe(false);
  });

  it('keeps the Client of a mode for the keys on their way, and has the Pane in sight at once', async () => {
    const { keeper, attach, cover, written, screen, overlay } = phone();
    cover(true);
    keeper.start('copy-mode');
    attach();
    keeper.type(text('q'));
    await settle();
    expect(written).toEqual(['q']);
    cover(false);
    await keeper.follow();
    expect(overlay()).toBeNull();
    expect(keeper.type(text('k'))).toBe(false);
    expect(screen.close).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1_000);
    expect(screen.close).toHaveBeenCalledTimes(1);
  });

  it('types no key of a screen after the link broke', async () => {
    const { keeper, attach, screen, pressed, back } = phone();
    keeper.start('command-prompt');
    keeper.type(text('a'));
    keeper.lost();
    attach();
    await settle();
    expect([pressed, back]).toEqual([[], []]);
    expect(screen.close).toHaveBeenCalled();
  });

  it('refuses a paste, which would run as commands in a mode', () => {
    const { keeper, refused } = phone();
    keeper.start('copy-mode');
    expect(keeper.type({ kind: 'paste', text: 'x', message: null })).toBe(true);
    expect(refused).toHaveLength(1);
  });

  it('scrolls a mode, and nothing under a menu', async () => {
    const { keeper, scrolled } = phone();
    expect(keeper.scroll(2)).toBe(false);
    keeper.start('display-menu');
    expect(keeper.scroll(2)).toBe(true);
    keeper.start('');
    keeper.scroll(3);
    keeper.scroll(4);
    keeper.scroll(5);
    await settle();
    expect(scrolled).toEqual([3, 9]);
  });
});
