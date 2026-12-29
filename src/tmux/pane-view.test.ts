import { SurfaceChanged } from './control-protocol';
import { createLog, type Log } from '@/diagnostics/log';
import { createScrollLog, type ScrollLog } from '@/diagnostics/scroll-log';
import { createTestClock } from '@/lib/test-clock';

import {
  createPaneView,
  OUTPUT_SETTLE_MS,
  SelectionCaptureFailed,
  type PaneReader,
  type PaneSurface,
  type SurfacePoint,
  type ScrollPosition,
} from './pane-view';
import type { PaneInput } from '@/outbox/outbox';
import { selectionRows, type SelectionRows } from './selection-rows';
import type { Grid, PaneState } from './tmux-client';

const bytes = (text: string) => new TextEncoder().encode(text);
const shown = (written: Uint8Array[]) =>
  written
    .map((chunk) => Array.from(chunk, (byte) => String.fromCharCode(byte)).join(''))
    .join('')
    .replace(//g, '<ESC>');

const GRID: Grid = { cols: 80, rows: 24 };
/** What a Surface says before it has been laid out. */
const PRE_LAYOUT: Grid = { cols: 32, rows: 11 };

const paneState = (over: Partial<PaneState> = {}): PaneState => ({
  cursorColumn: 0,
  cursorRow: 0,
  alternate: false,
  scrollbackLines: 100,
  width: 80,
  height: 24,
  wantsMouse: false,
  cursorShown: true,
  bracketedPaste: true,
  ...over,
});

/** A tmux whose answers the test sets, and which records what it was asked. */
function fakePane(state: PaneState = paneState()) {
  const asked: string[] = [];
  const sent: Uint8Array[] = [];
  let screen = ['live'];
  let scrollback = ['old'];
  /** What `capture-pane -J` says of a Selection's range, when the test wraps rows. */
  let joined: string[] | null = null;
  /** While set, every capture waits; `hold()` returns the way to let them go. */
  let holding = false;
  const waiting: (() => void)[] = [];
  /** While set, a capture for a Selection is refused. */
  let failing = false;

  const reader: PaneReader = {
    async paneState(paneId) {
      asked.push(`state ${paneId}`);
      return state;
    },
    async captureScreen(paneId, captured) {
      asked.push(`state ${paneId}`);
      asked.push(`capture ${paneId}`);
      if (holding) await new Promise<void>((resolve) => waiting.push(resolve));
      captured();
      return { state, lines: screen.map(bytes) };
    },
    async captureScrollback(paneId, start, end) {
      asked.push(`scrollback ${paneId} ${start}..${end}`);
      return scrollback.map(bytes);
    },
    async captureSelection(paneId, start, end) {
      asked.push(`selection ${paneId} ${start}..${end}`);
      if (failing) throw new Error('tmux refused it');
      // The Scrollback and then the screen, as one run of lines.
      // tmux stops at the first line of the Scrollback.
      const all = [...scrollback, ...screen];
      const from = Math.max(0, scrollback.length + start);
      const text = all.slice(from, scrollback.length + end + 1);
      const top = from;
      return {
        lines: text.map(bytes),
        top,
        rows: (cols) => selectionRows(text, joined ?? text, top, cols),
      };
    },
  };

  /** The Pane's way in, which records what the view gave it, in order. */
  const entered: string[] = [];
  const input: Pick<PaneInput, 'type' | 'press'> = {
    type(data, gesture = false) {
      entered.push(`${gesture ? 'gesture' : 'typed'} ${shown([data])}`);
      sent.push(data);
    },
    press(key) {
      entered.push(`key ${typeof key === 'string' ? key : key.key}`);
    },
  };

  return {
    reader,
    input,
    asked,
    sent,
    entered,
    set state(next: PaneState) {
      state = next;
    },
    set screen(next: string[]) {
      screen = next;
    },
    set scrollback(next: string[]) {
      scrollback = next;
    },
    set joined(next: string[]) {
      joined = next;
    },
    set failing(next: boolean) {
      failing = next;
    },
    /** Makes captures wait; returns the function that lets them all go. */
    hold(): () => void {
      holding = true;
      return () => {
        holding = false;
        for (const resume of waiting.splice(0)) resume();
      };
    },
  };
}

/**
 * A Surface that records everything written to it.
 *
 * The second of the two adapters the seam is there for: `expo-libghostty` in
 * production, this in the tests. It is what makes "the ref arrived after the
 * grid" a test case rather than a device session.
 */
function fakeSurface() {
  const written: Uint8Array[] = [];
  /** What the Selection Layer was given, and each time it was closed. */
  const selections: ({ rows: SelectionRows; press: SurfacePoint | null } | 'ended')[] = [];
  /** Where the press that began a Selection went after the Layer had it. */
  const follows: { point: SurfacePoint; lifted: boolean }[] = [];
  /** The links the Surface finds, by where they are drawn: "x,y" in whole points. */
  const links = new Map<string, string>();

  const surface: PaneSurface = {
    write: (data) => written.push(data),
    showSelection: (rows, press) => selections.push({ rows, press }),
    endSelection: () => selections.push('ended'),
    followSelectionPress: (point, lifted) => follows.push({ point, lifted }),
    linkAt: (point) => Promise.resolve(links.get(`${point.x},${point.y}`) ?? null),
  };

  return {
    surface,
    links,
    written,
    selections,
    follows,
  };
}

/**
 * A view as the Attach makes it. `shown` is what the Attach tells it first:
 * true for the active Pane while Typing is open, which is most of these tests.
 */
function viewOn(host: ReturnType<typeof fakePane>, paneId = '%0', shown = true, scrollLog?: ScrollLog, log?: Log) {
  const positions: (ScrollPosition | null)[] = [];
  const errors: unknown[] = [];
  const mouse: boolean[] = [];
  const cursor: number[] = [];
  const alternate: boolean[] = [];
  const paints: number[] = [];
  const clock = createTestClock();
  const screen = fakeSurface();

  const view = createPaneView(
    paneId,
    host.reader,
    host.input,
    {
      onScroll: (position) => positions.push(position),
      onError: (error) => errors.push(error),
      onMouseTracking: (wanted) => mouse.push(wanted),
      onRowInSight: (row) => cursor.push(row),
      onAlternate: (active) => alternate.push(active),
      onPainted: () => paints.push(clock.now()),
    },
    { clock, scrollLog, log },
  );
  view.setCursor(shown);

  return {
    view,
    screen,
    written: screen.written,
    positions,
    errors,
    mouse,
    cursor,
    alternate,
    paints,
    clock,
    tick: (ms: number) => clock.advance(ms),
  };
}

/** The ordinary way a Pane comes up: a Surface and a grid, in that order. */
async function paints(kit: ReturnType<typeof viewOn>, grid: Grid = GRID): Promise<void> {
  kit.view.setSurface(kit.screen.surface);
  kit.view.reportGrid(grid);
  await settle();
}

/** Lets every queued promise run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
}

describe('deciding when a Pane may be painted', () => {
  it('paints once it has a Surface and then a grid', async () => {
    const host = fakePane();
    host.screen = ['first line', 'second line'];
    const kit = viewOn(host, '%2');

    kit.view.setSurface(kit.screen.surface);
    kit.view.reportGrid(GRID);
    await settle();

    expect(shown(kit.written)).toContain('first line\r\nsecond line');
    expect(host.asked).toContain('capture %2');
  });

  it('paints just as readily when the grid arrived before the Surface', async () => {
    // The bug: one Pane of a split had its grid before its ref, and so was
    // never painted at all. Whichever comes last has to do the painting.
    const host = fakePane();
    host.screen = ['it painted'];
    const kit = viewOn(host);

    kit.view.reportGrid(GRID);
    kit.clock.advance(1000);
    expect(kit.written).toHaveLength(0);

    kit.view.setSurface(kit.screen.surface);
    await settle();

    expect(shown(kit.written)).toContain('it painted');
  });

  it('waits on nothing but the two facts: no timer stands between them and the paint', async () => {
    // There used to be a quarter of a second here, measured against a Surface
    // that dropped early writes. The Surface holds them itself now, so a
    // Pane with both halves is a Pane being captured this very turn.
    const host = fakePane();
    const kit = viewOn(host);

    kit.view.setSurface(kit.screen.surface);
    kit.view.reportGrid(GRID);
    expect(host.asked).toContain('capture %0');
  });

  it('ends up painted at the real grid when the pre-layout one came first', async () => {
    const host = fakePane();
    const kit = viewOn(host);

    kit.view.setSurface(kit.screen.surface);
    kit.view.reportGrid(PRE_LAYOUT);
    kit.clock.advance(6);
    kit.view.reportGrid(GRID);
    await settle();

    // The Scrollback is cut to the real grid's rows, whatever was painted first.
    kit.view.scroll(4, GRID);
    await settle();
    expect(host.asked).toContain('scrollback %0 -4..19');
  });

  it('repaints when a later grid is a real change', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    host.asked.length = 0;

    kit.view.reportGrid({ cols: 80, rows: 12 });
    kit.clock.advance(1);
    await settle();

    expect(host.asked.filter((each) => each.startsWith('capture'))).toHaveLength(1);
  });

  it('repaints when the same grid is reported again, because the Surface underneath is new', async () => {
    // The Surface reports once per grid per surface the library has built
    // under it. The same grid twice is therefore never a repeat: it is a
    // surface rebuilt blank at the old size, and a Pane that shrugged it off
    // was a Pane showing nothing with no way to notice.
    const host = fakePane();
    host.screen = ['still here'];
    const kit = viewOn(host);
    await paints(kit);
    host.asked.length = 0;
    kit.written.length = 0;

    kit.view.reportGrid(GRID);
    await settle();

    expect(host.asked.filter((each) => each.startsWith('capture'))).toHaveLength(1);
    expect(shown(kit.written)).toContain('still here');
  });
});

describe('a Pane that loses its Surface and gains another', () => {
  it('writes nothing while it has none', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.setSurface(null);
    kit.view.receive(bytes('output while away'));
    kit.clock.advance(1000);
    await settle();

    expect(kit.written).toHaveLength(0);
  });

  it('resyncs from a fresh capture when a new one arrives', async () => {
    // Home, and back again. The Attach never went away, so the Connection is
    // not remade — but the Surface is new and blank, and what is on the Pane
    // now is the truth rather than what was on it when the screen left.
    const host = fakePane();
    host.screen = ['as it was'];
    const kit = viewOn(host);
    await paints(kit);

    kit.view.setSurface(null);
    host.screen = ['as it is now'];
    const second = fakeSurface();

    kit.view.setSurface(second.surface);
    kit.view.reportGrid(GRID);
    await settle();

    expect(shown(second.written)).toContain('as it is now');
  });

  it('waits for the new Surface to report rather than painting it at the old one’s grid', async () => {
    // Every Surface reports its grid, so the one arriving will say what it
    // is. Painting it at the last one's grid first was a capture spent on a
    // guess — and a wrong one after a rotation while the screen was away.
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.setSurface(null);
    host.asked.length = 0;

    const second = fakeSurface();
    kit.view.setSurface(second.surface);
    await settle();
    expect(host.asked).toEqual([]);

    kit.view.reportGrid({ cols: 80, rows: 12 });
    await settle();
    expect(host.asked.filter((each) => each.startsWith('capture'))).toHaveLength(1);
  });

  it('does not paint the new Surface with the screen the old one asked for', async () => {
    const host = fakePane();
    host.screen = ['for the first'];
    const release = host.hold();
    const kit = viewOn(host);

    kit.view.setSurface(kit.screen.surface);
    kit.view.reportGrid(GRID);

    const second = fakeSurface();
    kit.view.setSurface(second.surface);
    kit.view.reportGrid(GRID);

    host.screen = ['for the second'];
    release();
    await settle();

    expect(shown(second.written)).not.toContain('for the first');
    expect(shown(second.written)).toContain('for the second');
  });
});

describe('the app going to the background', () => {
  it('writes nothing to a Surface nobody is looking at', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.setPaused(true);
    kit.view.receive(bytes('output while suspended'));
    kit.clock.advance(1000);
    await settle();

    expect(kit.written).toHaveLength(0);
  });

  it('resyncs on the way back rather than replaying what was missed', async () => {
    const host = fakePane();
    host.screen = ['before'];
    const kit = viewOn(host);
    await paints(kit);

    kit.view.setPaused(true);
    host.screen = ['after'];
    kit.view.setPaused(false);
    await settle();

    expect(shown(kit.written)).toContain('after');
  });
});

describe('showing a Pane', () => {
  it('puts the cursor back where tmux says it is', async () => {
    const host = fakePane(paneState({ cursorColumn: 12, cursorRow: 3 }));
    const kit = viewOn(host);
    await paints(kit);
    expect(shown(kit.written)).toContain('<ESC>[4;13H');
  });

  it('reads the screen and the cursor in one round trip', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    // Both written before either is answered, which is what makes it one.
    expect(host.asked.slice(0, 2).sort()).toEqual(['capture %0', 'state %0']);
  });

  it('streams output once the repaint has landed', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.receive(bytes('after'));
    expect(shown(kit.written)).toBe('after');
  });

  it('does not append bytes already in the capture', async () => {
    const host = fakePane();
    const release = host.hold();
    const kit = viewOn(host);
    kit.view.setSurface(kit.screen.surface);
    kit.view.reportGrid(GRID);
    await settle();

    kit.view.receive(bytes('before'));
    host.screen = ['before'];
    release();
    await settle();

    expect(shown(kit.written).split('before').length - 1).toBe(1);
  });

  it('holds output that arrives mid-repaint, and writes it on top', async () => {
    const host = fakePane();
    host.screen = ['painted'];
    const release = host.hold();
    const kit = viewOn(host);

    kit.view.setSurface(kit.screen.surface);
    kit.view.reportGrid(GRID);
    await settle();

    release();
    await Promise.resolve();
    kit.view.receive(bytes('while painting'));
    // Only the hidden cursor every new Surface is given.
    expect(shown(kit.written)).toBe('<ESC>[?25l');

    await settle();

    const text = shown(kit.written);
    expect(text).toContain('painted');
    expect(text.indexOf('painted')).toBeLessThan(text.indexOf('while painting'));
  });

  it('tells the Screen a repaint landed, which is what clears a line of trouble', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    expect(kit.paints).toHaveLength(1);
  });
});

describe('typing', () => {
  it('sends what was typed to the Pane', async () => {
    const host = fakePane();
    const kit = viewOn(host, '%4');
    await paints(kit);

    kit.view.type(bytes('hi'));
    await settle();

    expect(host.entered).toEqual(['typed hi']);
  });

  it('carries bytes no keyboard has, unchanged', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);

    kit.view.type(Uint8Array.of(0x1b, 0x5b, 0x41, 0xff));
    await settle();

    expect([...host.sent[0]]).toEqual([0x1b, 0x5b, 0x41, 0xff]);
  });

  it('spends a keystroke getting back to the bottom, and does not forward it', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(2, GRID);
    await settle();
    host.sent.length = 0;

    kit.view.type(bytes('x'));
    await settle();

    expect(host.sent).toHaveLength(0);
    expect(kit.positions[kit.positions.length - 1]).toBeNull();
  });
});

describe('a key from the Key Row', () => {
  it('sends tmux the name, not the bytes', async () => {
    const host = fakePane();
    const kit = viewOn(host, '%4');
    await paints(kit);

    kit.view.press('Up');
    await settle();

    expect(host.entered).toEqual(['key Up']);
  });

  it('arrives where it was pressed, not past what was typed before it', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);

    kit.view.type(bytes('a'));
    kit.view.type(bytes('b'));
    kit.view.press('C-c');
    kit.view.type(bytes('c'));
    await settle();

    expect(host.entered).toEqual(['typed a', 'typed b', 'key C-c', 'typed c']);
  });

  it('spends itself getting back to the bottom, like a keystroke', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(2, GRID);
    await settle();
    host.asked.length = 0;

    kit.view.press('Up');
    await settle();

    expect(host.asked.some((each) => each.startsWith('key '))).toBe(false);
    expect(kit.positions[kit.positions.length - 1]).toBeNull();
  });
});

describe('a key that must reach the Pane, as Stop sends', () => {
  it('leaves the Scrollback and arrives, where press would spend itself getting back', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(2, GRID);
    await settle();

    kit.view.pressNow('Escape');
    await settle();

    expect(host.entered).toEqual(['key Escape']);
    expect(kit.positions[kit.positions.length - 1]).toBeNull();
  });

  it('arrives from the bottom as press does', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);

    kit.view.pressNow('Escape');
    await settle();

    expect(host.entered).toEqual(['key Escape']);
  });
});

describe('scrolling a shell’s Scrollback', () => {
  it('paints the Scrollback tmux is holding, without entering copy-mode', async () => {
    const host = fakePane();
    host.scrollback = ['older output'];
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.scroll(10, GRID);
    await settle();

    // Ten lines back, a screen's worth from there.
    expect(host.asked).toContain('scrollback %0 -10..13');
    expect(shown(kit.written)).toContain('older output');
    expect(host.sent).toHaveLength(0);
  });

  it('says how far back it is, and how much Scrollback there is', async () => {
    const host = fakePane(paneState({ scrollbackLines: 240 }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(15, GRID);
    await settle();

    expect(kit.positions[kit.positions.length - 1]).toEqual({ back: 15, scrollbackLines: 240 });
  });

  it('stops where tmux ran out of Scrollback', async () => {
    const host = fakePane(paneState({ scrollbackLines: 7 }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(250, GRID);
    await settle();

    expect(kit.positions[kit.positions.length - 1]).toEqual({ back: 7, scrollbackLines: 7 });
  });

  it('reaches the bottom cleanly, cursor and all', async () => {
    const host = fakePane(paneState({ cursorColumn: 5, cursorRow: 1 }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(10, GRID);
    await settle();
    kit.written.length = 0;

    kit.view.scroll(-50, GRID);
    await settle();

    expect(kit.positions[kit.positions.length - 1]).toBeNull();
    expect(shown(kit.written)).toContain('<ESC>[2;6H');
  });

  it('jumps back to the live bottom on request', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(20, GRID);
    await settle();

    kit.view.jumpToLatest();
    await settle();

    expect(kit.positions[kit.positions.length - 1]).toBeNull();
  });

  it('holds the past still while the Pane keeps writing', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(10, GRID);
    await settle();
    kit.written.length = 0;

    kit.view.receive(bytes('live output'));
    expect(kit.written).toHaveLength(0);
  });

  it('paints only where the flick ended, not everywhere it passed', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    host.asked.length = 0;

    kit.view.scroll(5, GRID);
    kit.view.scroll(5, GRID);
    kit.view.scroll(5, GRID);
    await settle();

    const captures = host.asked.filter((each) => each.startsWith('scrollback'));
    expect(captures).toHaveLength(2);
    expect(captures[captures.length - 1]).toBe('scrollback %0 -15..8');
  });

  it('has nowhere to go in a Pane with no Scrollback', async () => {
    const host = fakePane(paneState({ scrollbackLines: 0 }));
    const kit = viewOn(host);
    await paints(kit);
    kit.positions.length = 0;

    kit.view.scroll(15, GRID);
    await settle();

    expect(host.asked.filter((each) => each.startsWith('scrollback'))).toHaveLength(0);
    expect(kit.positions).toEqual([]);
  });
});

describe('scrolling a full-screen application', () => {
  it('hands the wheel to one that asked for the mouse', async () => {
    const host = fakePane(paneState({ alternate: true, wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);

    kit.view.scroll(10, GRID);
    await settle();

    // Ten lines is two notches of the wheel, aimed at the middle of the
    // Surface.
    expect(host.entered).toEqual(['gesture <ESC>[<64;40;12M<ESC>[<64;40;12M']);
    expect(host.asked.filter((each) => each.startsWith('scrollback'))).toHaveLength(0);
  });

  it('sends cursor keys to one that did not, which would ignore a wheel', async () => {
    // `less` and `man` read nothing else; tmux 3.6 dropped the option that
    // used to do this translation.
    const host = fakePane(paneState({ alternate: true, wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);

    kit.view.scroll(5, GRID);
    await settle();

    expect(host.entered).toEqual([`gesture ${'<ESC>[A'.repeat(5)}`]);
  });

  it('carries a part-notch rather than dropping it', async () => {
    // A finger is not a wheel. Four lines is less than a notch, and throwing
    // the remainder away is a slow drag over `less` that moves nothing at all
    // — and a flick whose last, smallest frames count for nothing.
    const host = fakePane(paneState({ alternate: true, wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);

    kit.view.scroll(4, GRID);
    await settle();
    expect(host.sent).toHaveLength(0);

    kit.view.scroll(2, GRID);
    await settle();
    expect(shown(host.sent)).toBe('<ESC>[<64;40;12M');
  });

  it('scrolls down as readily as up', async () => {
    const host = fakePane(paneState({ alternate: true, wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);

    kit.view.scroll(-5, GRID);
    await settle();

    expect(shown(host.sent)).toBe('<ESC>[<65;40;12M');
  });

  it('follows the Pane changing what it is running', async () => {
    const host = fakePane(paneState({ alternate: false, scrollbackLines: 0 }));
    const kit = viewOn(host);
    await paints(kit);

    // `less` starts, which nothing tells this view about.
    host.state = paneState({ alternate: true, wantsMouse: false });

    // A gesture while the reading is still fresh is routed by what was true
    // when it was taken.
    kit.view.scroll(5, GRID);
    await settle();
    expect(host.sent).toHaveLength(0);

    // Once it has gone stale, the gesture that finds it so asks again — so the
    // drag is routed by its second frame rather than by the next drag.
    kit.tick(2000);
    kit.view.scroll(5, GRID);
    await settle();
    kit.view.scroll(5, GRID);
    await settle();

    expect(shown(host.sent)).toBe('<ESC>[A'.repeat(5));
  });
});

describe('a view that has been let go', () => {
  it('writes nothing more, and leaves no timer behind', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.dispose();
    kit.written.length = 0;
    kit.view.receive(bytes('too late'));
    kit.view.type(bytes('x'));
    kit.clock.advance(1000);

    await settle();
    expect(kit.written).toHaveLength(0);
    expect(host.sent).toHaveLength(0);
    expect(kit.clock.pending()).toBe(0);
  });
});

describe('tapping a Pane', () => {
  it('sends a click to an application that asked for the mouse', async () => {
    const host = fakePane(paneState({ wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);

    expect(kit.view.click(12, 5)).toBe(true);
    await settle();

    // Press and release together, so nothing is left held down.
    expect(host.entered).toEqual(['gesture <ESC>[<0;12;5M<ESC>[<0;12;5m']);
  });

  it('sends nothing to a shell, which would only see the escape as text', async () => {
    const host = fakePane(paneState({ wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);

    expect(kit.view.click(12, 5)).toBe(false);
    await settle();
    expect(host.sent).toHaveLength(0);
  });

  it('spends a tap getting back to the bottom rather than clicking the past', async () => {
    const host = fakePane(paneState({ wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(2, GRID);
    await settle();
    host.sent.length = 0;

    expect(kit.view.click(12, 5)).toBe(true);
    await settle();

    expect(host.sent).toHaveLength(0);
    expect(kit.positions[kit.positions.length - 1]).toBeNull();
  });

  it('says nothing about a Pane it has never read', () => {
    const host = fakePane(paneState({ wantsMouse: true }));
    const kit = viewOn(host);
    expect(kit.view.click(1, 1)).toBe(false);
  });
});

describe('a tap on a link', () => {
  const AT = { x: 30, y: 12 };
  const HELD = { x: 40, y: 12 };

  it('finds the link under the finger on the Surface', async () => {
    const host = fakePane(paneState({ wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);
    kit.screen.links.set('30,12', 'https://example.dev/docs');

    expect(await kit.view.linkAt(AT, 30, 12)).toBe('https://example.dev/docs');
    expect(await kit.view.linkAt({ x: 1, y: 1 }, 1, 1)).toBeNull();
    // Finding it sends the application nothing.
    expect(host.sent).toHaveLength(0);
  });

  it('finds links in the Scrollback where they are drawn', async () => {
    const host = fakePane(paneState({ wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.scroll(2, GRID);
    await settle();
    kit.screen.links.set('30,12', 'https://example.dev/old');

    expect(await kit.view.linkAt(AT, 30, 12)).toBe('https://example.dev/old');
  });

  it('reads the row from tmux when the program listens for the mouse and the Surface sees no link', async () => {
    const host = fakePane(paneState({ wantsMouse: true, scrollbackLines: 1 }));
    host.screen = ['open https://example.dev/row now'];
    const kit = viewOn(host);
    await paints(kit);

    expect(await kit.view.linkAt(AT, 9, 1)).toBe('https://example.dev/row');
    expect(await kit.view.linkAt(AT, 3, 1)).toBeNull();
    expect(host.sent).toHaveLength(0);
  });

  it('opens the whole of a URL that tmux wrapped onto the next row', async () => {
    const host = fakePane(paneState({ wantsMouse: true, scrollbackLines: 1, width: 12 }));
    host.screen = ['x https://ex', 'ample.dev/ab', 'cd'];
    host.joined = ['old', 'x https://example.dev/abcd'];
    const kit = viewOn(host);
    await paints(kit);

    expect(await kit.view.linkAt(AT, 2, 3)).toBe('https://example.dev/abcd');
    expect(await kit.view.linkAt(AT, 5, 1)).toBe('https://example.dev/abcd');
  });

  it('does not ask the Surface when the program listens for the mouse', async () => {
    const host = fakePane(paneState({ wantsMouse: true, scrollbackLines: 1 }));
    host.screen = ['no link in this row'];
    const kit = viewOn(host);
    await paints(kit);
    kit.screen.links.set('30,12', 'https://example.dev/docs');

    expect(await kit.view.linkAt(AT, 30, 1)).toBeNull();
  });

  it('does not read the row for a Pane that does not listen for the mouse', async () => {
    const host = fakePane(paneState({ wantsMouse: false }));
    host.scrollback = ['open https://example.dev/row now'];
    const kit = viewOn(host);
    await paints(kit);

    expect(await kit.view.linkAt(AT, 9, 1)).toBeNull();
  });

  it('finds none while a Selection holds the Pane, or with no Surface', async () => {
    const host = fakePane(paneState({ wantsMouse: true }));
    const kit = viewOn(host);
    expect(await kit.view.linkAt(AT, 30, 12)).toBeNull();
    await paints(kit);
    kit.screen.links.set('30,12', 'https://example.dev/docs');
    kit.view.beginSelection(HELD);
    await settle();

    expect(await kit.view.linkAt(AT, 30, 12)).toBeNull();
  });
});

describe('telling the Screen what a tap should mean', () => {
  it('reports mouse tracking when the Pane is first painted', async () => {
    const host = fakePane(paneState({ wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);
    expect(kit.mouse).toEqual([true]);
  });

  it('says nothing for a Pane that never wanted it', async () => {
    const host = fakePane(paneState({ wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);
    expect(kit.mouse).toEqual([]);
  });

  it('notices an application turning it on, from output alone', async () => {
    // Nothing in the control protocol announces mouse tracking: an application
    // turns it on by writing to its own screen. Output is the only sign.
    const host = fakePane(paneState({ wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);

    host.state = paneState({ wantsMouse: true });
    kit.tick(2000);
    kit.view.receive(bytes('claude starting'));
    await settle();

    expect(kit.mouse).toEqual([true]);
  });

  it('does not ask again for every byte of a chatty Pane', async () => {
    const host = fakePane(paneState({ wantsMouse: false }));
    const kit = viewOn(host);
    await paints(kit);
    host.asked.length = 0;

    for (let at = 0; at < 20; at += 1) kit.view.receive(bytes('noise'));
    await settle();

    expect(host.asked.filter((each) => each.startsWith('state'))).toHaveLength(0);
  });

  it('reports it turning off again', async () => {
    const host = fakePane(paneState({ wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit);

    host.state = paneState({ wantsMouse: false });
    kit.tick(2000);
    kit.view.receive(bytes('claude exited'));
    await settle();

    expect(kit.mouse).toEqual([true, false]);
  });
});

describe('which Pane draws a cursor', () => {
  it('draws one by default, because a single Pane is the Pane', async () => {
    const host = fakePane(paneState({ cursorColumn: 5, cursorRow: 1 }));
    const kit = viewOn(host);
    await paints(kit);
    expect(shown(kit.written)).toContain('<ESC>[2;6H');
  });

  it('hides it the moment the Pane stops being the one being typed in', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.setCursor(false);

    expect(shown(kit.written)).toBe('<ESC>[?25l');
  });

  it('keeps it hidden through a repaint, rather than letting it back', async () => {
    const host = fakePane(paneState({ cursorColumn: 5, cursorRow: 1 }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.setCursor(false);
    kit.written.length = 0;

    // A resize, which is what makes tmux redraw and this view repaint.
    kit.view.reportGrid({ cols: 80, rows: 30 });
    kit.clock.advance(1);
    await settle();

    // Put where tmux has it all the same — see ScreenPaint.cursorVisible. A
    // hidden cursor that is nowhere in particular is one that reappears in the
    // wrong place the moment the Pane is tapped.
    expect(shown(kit.written)).toContain('<ESC>[2;6H');
    expect(shown(kit.written)).not.toContain('<ESC>[?25h');
  });

  it('leaves it hidden after a repaint when the application hid it', async () => {
    // Claude Code and Codex hide the terminal's cursor and draw their own. A
    // repaint that showed it anyway put a second, blue one beside theirs.
    const host = fakePane(paneState({ cursorColumn: 5, cursorRow: 1, cursorShown: false }));
    const kit = viewOn(host);
    await paints(kit);

    expect(shown(kit.written)).toContain('<ESC>[2;6H');
    expect(shown(kit.written)).not.toContain('<ESC>[?25h');
  });

  it('leaves it hidden when the Pane takes the keyboard, if the application hid it', async () => {
    const host = fakePane(paneState({ cursorShown: false }));
    const kit = viewOn(host);
    await paints(kit);
    kit.view.setCursor(false);
    kit.written.length = 0;

    kit.view.setCursor(true);

    expect(shown(kit.written)).not.toContain('<ESC>[?25h');
  });

  it('brings it back when the Pane takes the keyboard again', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.setCursor(false);
    kit.written.length = 0;

    kit.view.setCursor(true);

    expect(shown(kit.written)).toBe('<ESC>[?25h');
  });

  it('puts it back down when the application in the Pane asks for it back', async () => {
    // The real source of a second cursor, and the one a single instruction
    // could not close: an unattended Pane is still running something, and
    // anything that redraws — a TUI, a shell drawing its prompt — ends its
    // redraw with its own `?25h`. Told once at the start, the Pane simply had
    // its cursor handed back a moment later.
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.view.setCursor(false);
    kit.written.length = 0;

    kit.view.receive(bytes('[?25hhello'));

    expect(shown(kit.written)).toBe('<ESC>[?25hhello<ESC>[?25l');
  });

  it('takes the keyboard flags back when the application in the Pane asks for kitty keys', async () => {
    // tmux encodes keys for the Pane; a Surface in the Pane's kitty mode sent
    // ctrl-r as `ESC [ 114 ; 5 u`, which a shell printed.
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.receive(bytes('\u001b[>5u'));

    expect(shown(kit.written)).toBe('<ESC>[>5u<ESC>[=1;1u');
  });

  it('leaves the output of the Pane that has the keyboard alone', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;

    kit.view.receive(bytes('hello'));

    expect(shown(kit.written)).toBe('hello');
  });

  it('says nothing when asked for what it already does', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    kit.written.length = 0;
    kit.view.setCursor(true);
    expect(kit.written).toHaveLength(0);
  });
});

/** Whether the last DECTCEM the Surface got left its cursor shown, or null for none. */
function lastCursor(written: Uint8Array[]): 'shown' | 'hidden' | null {
  const text = shown(written);
  const at = Math.max(text.lastIndexOf('<ESC>[?25h'), text.lastIndexOf('<ESC>[?25l'));
  if (at < 0) return null;
  return text.startsWith('<ESC>[?25h', at) ? 'shown' : 'hidden';
}

type CursorStep =
  | 'surface'
  | 'paint'
  | 'cursor on'
  | 'cursor off'
  | 'output shows it'
  | 'dispose';

describe('a cursor only where keys go', () => {
  it.each<[string, boolean, CursorStep[], 'shown' | 'hidden']>([
    ['a new Surface, before anything paints it', true, ['surface'], 'hidden'],
    ['a new Surface whose Pane may draw one, not yet painted', false, ['cursor on', 'surface'], 'hidden'],
    ['a first paint where keys go', true, ['surface', 'paint'], 'shown'],
    ['a first paint while Typing is not open', false, ['surface', 'paint'], 'hidden'],
    ['Typing opening on a painted Pane', false, ['surface', 'paint', 'cursor on'], 'shown'],
    ['Typing closing on a painted Pane', true, ['surface', 'paint', 'cursor off'], 'hidden'],
    ['Typing opening before the first paint, then the paint', false, ['surface', 'cursor on', 'paint'], 'shown'],
    ['output that asks for the cursor before the first paint', true, ['surface', 'output shows it'], 'hidden'],
    ['output that asks for it while Typing is not open', false, ['surface', 'paint', 'output shows it'], 'hidden'],
    ['a view let go, as on a lost Connection', true, ['surface', 'paint', 'dispose'], 'hidden'],
  ])('%s', async (_, open, steps, expected) => {
    const host = fakePane();
    const kit = viewOn(host, '%0', open);
    for (const step of steps) {
      if (step === 'surface') kit.view.setSurface(kit.screen.surface);
      if (step === 'paint') kit.view.reportGrid(GRID);
      if (step === 'cursor on') kit.view.setCursor(true);
      if (step === 'cursor off') kit.view.setCursor(false);
      if (step === 'output shows it') kit.view.receive(bytes('\u001b[?25h$ '));
      if (step === 'dispose') kit.view.dispose();
      await settle();
    }
    expect(lastCursor(kit.written)).toBe(expected);
  });

  it('hides it on a new Surface until that Surface is painted', async () => {
    const host = fakePane();
    const kit = viewOn(host);
    await paints(kit);
    const release = host.hold();
    const other = fakeSurface();

    kit.view.setSurface(other.surface);
    kit.view.reportGrid(GRID);
    await settle();
    expect(lastCursor(other.written)).toBe('hidden');

    release();
    await settle();
    expect(lastCursor(other.written)).toBe('shown');
  });

  it('leaves it hidden where the program in the Pane hides it, whatever Typing does', async () => {
    const host = fakePane(paneState({ cursorShown: false }));
    const kit = viewOn(host, '%0', false);
    await paints(kit);
    kit.view.setCursor(true);
    kit.view.setCursor(false);
    kit.view.setCursor(true);
    expect(lastCursor(kit.written)).toBe('hidden');
  });
});

describe('telling the Screen where the cursor is', () => {
  it('reports the row once the Pane is painted', async () => {
    const host = fakePane(paneState({ cursorRow: 7 }));
    const kit = viewOn(host);
    await paints(kit);
    expect(kit.cursor).toEqual([7]);
  });

  it('reads the Pane once more when its output stops', async () => {
    // The throttled readings are all taken before the chunk that prompted
    // them is written, so the last one of a burst describes the Pane as it was
    // before the burst finished. Thirty lines of output carry the cursor
    // under the keyboard, and the Window has to follow it. See readWhenSettled.
    const host = fakePane(paneState({ cursorRow: 7 }));
    const kit = viewOn(host);
    await paints(kit);

    host.state = paneState({ cursorRow: 37 });
    kit.view.receive(bytes('a burst'));
    kit.view.receive(bytes('and the rest of it'));
    await settle();
    // Nothing yet: the reading this burst triggered was taken before it landed.
    expect(kit.cursor).toEqual([7]);

    kit.tick(OUTPUT_SETTLE_MS);
    await settle();
    expect(kit.cursor).toEqual([7, 37]);
  });

  it('keeps the last row in sight for a full-screen program', async () => {
    // Claude Code at 49x40, as tmux reported it: the cursor on the prompt and
    // three rows of footer under it, which the keyboard covered.
    const host = fakePane(paneState({ cursorRow: 36, height: 40, alternate: true }));
    const kit = viewOn(host);
    await paints(kit);
    expect(kit.cursor).toEqual([39]);
  });

  it('says nothing for a cursor that has not moved', async () => {
    const host = fakePane(paneState({ cursorRow: 7 }));
    const kit = viewOn(host);
    await paints(kit);

    kit.tick(2000);
    kit.view.receive(bytes('same row'));
    await settle();
    kit.tick(OUTPUT_SETTLE_MS);
    await settle();

    expect(kit.cursor).toEqual([7]);
  });

  it('asks no more than once for a burst, however many chunks it comes in', async () => {
    const host = fakePane(paneState({ cursorRow: 7 }));
    const kit = viewOn(host);
    await paints(kit);
    kit.tick(2000);
    host.asked.length = 0;

    for (let at = 0; at < 20; at += 1) {
      kit.view.receive(bytes('chunk'));
      kit.tick(OUTPUT_SETTLE_MS / 2);
    }
    await settle();
    kit.tick(OUTPUT_SETTLE_MS);
    await settle();

    // Three seconds of chunks: two throttled readings, a second and a half
    // apart, and one settled reading at the end. A chatty Pane costs three,
    // not twenty — and the settled one is the only one that saw the end.
    expect(host.asked.filter((each) => each.startsWith('state'))).toHaveLength(3);
  });
});

describe('a Selection on a Pane', () => {
  const PRESS = { x: 40, y: 12 };
  const SMALL: Grid = { cols: 80, rows: 3 };

  function shellWithHistory() {
    const host = fakePane(paneState({ scrollbackLines: 4 }));
    host.scrollback = ['old 1', 'old 2', 'old 3', 'old 4'];
    host.screen = ['$ make', 'done', '$'];
    return host;
  }

  it('does not freeze a Pane that has no Surface', () => {
    const kit = viewOn(shellWithHistory());
    expect(kit.view.beginSelection(PRESS)).toBe(false);
  });

  it('gives the Selection Layer the text of the rows it paints, with the press', async () => {
    const host = shellWithHistory();
    const kit = viewOn(host);
    await paints(kit, SMALL);
    kit.written.length = 0;

    expect(kit.view.beginSelection(PRESS)).toBe(true);
    expect(kit.view.beginSelection(PRESS)).toBe(false);
    await settle();

    expect(shown(kit.written)).toContain('$ make\r\ndone\r\n$');
    expect(kit.screen.selections).toEqual([
      {
        press: PRESS,
        rows: {
          top: 4,
          rows: [
            { line: 4, text: '$ make', wraps: false },
            { line: 5, text: 'done', wraps: false },
            { line: 6, text: '$', wraps: false },
          ],
        },
      },
    ]);
  });

  it('passes the press that began a Selection on to the Layer, and nothing without one', async () => {
    const kit = viewOn(shellWithHistory());
    await paints(kit, SMALL);

    kit.view.followSelectionPress({ x: 1, y: 2 }, false);
    expect(kit.screen.follows).toEqual([]);

    kit.view.beginSelection(PRESS);
    kit.view.followSelectionPress({ x: 60, y: 12 }, false);
    kit.view.followSelectionPress({ x: 70, y: 12 }, true);
    expect(kit.screen.follows).toEqual([
      { point: { x: 60, y: 12 }, lifted: false },
      { point: { x: 70, y: 12 }, lifted: true },
    ]);
  });

  it('drops output while the Selection holds the Pane, and paints live again after it', async () => {
    const host = shellWithHistory();
    const kit = viewOn(host);
    await paints(kit, SMALL);
    kit.view.beginSelection(PRESS);
    await settle();
    kit.written.length = 0;

    kit.view.receive(bytes('new output'));
    expect(shown(kit.written)).toBe('');

    host.screen = ['done', '$', 'new output'];
    kit.view.endSelection();
    await settle();

    expect(kit.screen.selections.at(-1)).toBe('ended');
    expect(shown(kit.written)).toContain('new output');
    kit.view.receive(bytes('more'));
    expect(shown(kit.written)).toContain('more');
  });

  it('follows a drag into the Scrollback, and says which line is at the top', async () => {
    const host = shellWithHistory();
    const kit = viewOn(host);
    await paints(kit, SMALL);
    kit.view.beginSelection(PRESS);
    await settle();

    kit.view.scroll(2, SMALL);
    await settle();

    const last = kit.screen.selections.at(-1);
    expect(last).toMatchObject({ press: null, rows: { top: 2 } });
    expect(last !== 'ended' && last?.rows.rows.map((row) => row.text)).toEqual([
      'old 3',
      'old 4',
      '$ make',
    ]);
    expect(shown(kit.written)).toContain('old 3\r\nold 4\r\n$ make');
  });

  it('reads the lines between a far jump and the lines the Layer has', async () => {
    const host = fakePane(paneState({ scrollbackLines: 9 }));
    host.scrollback = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    host.screen = ['a', 'b', 'c'];
    const kit = viewOn(host);
    await paints(kit, SMALL);
    kit.view.beginSelection(PRESS);
    await settle();

    kit.view.scroll(9, SMALL);
    await settle();

    expect(host.asked).toContain('selection %0 -9..-1');
    const last = kit.screen.selections.at(-1);
    expect(last).toMatchObject({ rows: { top: 0 } });
    expect(last !== 'ended' && last?.rows.rows).toHaveLength(9);
    // Only the screenful at the new position is painted.
    expect(shown(kit.written)).toContain('1\r\n2\r\n3<ESC>[0m');
  });

  it('sends a full-screen program nothing from a drag', async () => {
    const host = fakePane(paneState({ alternate: true, wantsMouse: true }));
    const kit = viewOn(host);
    await paints(kit, SMALL);
    kit.view.beginSelection(PRESS);
    await settle();

    kit.view.scroll(10, SMALL);
    await settle();

    expect(host.sent).toEqual([]);
    expect(kit.view.click(1, 1)).toBe(false);
  });

  it('ends the Selection and reports it when tmux refuses the text', async () => {
    const host = shellWithHistory();
    const kit = viewOn(host);
    await paints(kit, SMALL);
    host.failing = true;

    kit.view.beginSelection(PRESS);
    await settle();

    expect(kit.screen.selections).toEqual(['ended']);
    expect(kit.errors).toHaveLength(1);
    // Its own kind, so the Screen tells the person the long press is lost.
    expect(kit.errors[0]).toBeInstanceOf(SelectionCaptureFailed);
    expect((kit.errors[0] as SelectionCaptureFailed).reason).toEqual(new Error('tmux refused it'));
    kit.view.receive(bytes('live again'));
    expect(shown(kit.written)).toContain('live again');
  });

  it('says in the Log why it refuses a Selection, and how long the rows took after the press', async () => {
    const book = createLog();
    const lines = () => book.entries().filter((entry) => entry.tag === 'pane %0').map((entry) => entry.text);
    const host = shellWithHistory();
    const kit = viewOn(host, '%0', true, undefined, book);

    expect(kit.view.beginSelection(PRESS)).toBe(false);
    await paints(kit, SMALL);
    expect(kit.view.beginSelection(PRESS)).toBe(true);
    expect(kit.view.beginSelection(PRESS)).toBe(false);
    await settle();

    const said = lines().filter((line) => line.includes('Selection'));
    expect(said[0]).toBe('Selection refused at 40,12: no Surface');
    expect(said[1]).toBe('Selection asked for at 40,12');
    expect(said[2]).toBe('Selection refused at 40,12: a Selection is already open');
    expect(said[3]).toBe('painted 3 lines for the Selection, 0 back, 0 ms after the press');
  });
});


describe('telling the Screen which screen the Pane uses', () => {
  it('reports the first normal screen after the view is created', async () => {
    const kit = viewOn(fakePane(paneState({ alternate: false })));
    await paints(kit);
    expect(kit.alternate).toEqual([false]);
  });

  it('reports alternate entry and exit even when the cursor row stays the same', async () => {
    const host = fakePane(paneState({ cursorRow: 7, height: 40, alternate: true }));
    const kit = viewOn(host);
    await paints(kit);
    expect(kit.alternate).toEqual([true]);

    host.state = paneState({ cursorRow: 7, alternate: false });
    kit.view.receive(bytes('leave alternate screen'));
    kit.tick(OUTPUT_SETTLE_MS);
    await settle();
    expect(kit.alternate).toEqual([true, false]);
    expect(kit.cursor).toEqual([39, 7]);

    kit.view.receive(bytes('shell output'));
    kit.tick(OUTPUT_SETTLE_MS);
    await settle();
    expect(kit.alternate).toEqual([true, false]);
  });
});

describe('Scroll logging in the Scrollback', () => {
  function scrolling(on = true) {
    const book = createLog();
    const scrollLog = createScrollLog(book);
    scrollLog.set(on);
    const lines = () => book.entries().filter((entry) => entry.tag === 'scroll' && !entry.text.startsWith('scroll logging')).map((entry) => entry.text);
    return { scrollLog, lines };
  }

  it('says each time something other than the user takes the Pane back to the bottom, and who did', async () => {
    const { scrollLog, lines } = scrolling();
    const kit = viewOn(fakePane(), '%3', true, scrollLog);
    await paints(kit);

    kit.view.scroll(20, GRID);
    kit.view.jumpToLatest();
    kit.view.scroll(20, GRID);
    kit.view.type(new Uint8Array([97]));
    kit.view.scroll(20, GRID);
    kit.view.setSurface(null);

    expect(lines().filter((line) => line.includes('→'))).toEqual([
      'pane %3 scrollback 20 → 0 (jump to latest)',
      'pane %3 scrollback 20 → 0 (typed key)',
      'pane %3 scrollback 20 → 0 (surface replaced)',
    ]);
  });

  it('says a drag through the Scrollback once a second', async () => {
    const { scrollLog, lines } = scrolling();
    const kit = viewOn(fakePane(), '%3', true, scrollLog);
    await paints(kit);

    for (let i = 0; i < 50; i += 1) {
      kit.view.scroll(1, GRID);
      kit.tick(100);
    }

    expect(lines().length).toBeLessThanOrEqual(6);
    expect(lines()[0]).toBe('pane %3 scrollback 1 of 100 (scrolled)');
  });

  it('says output that came while the Scrollback is held back, at most once a second', async () => {
    const host = fakePane();
    const { scrollLog, lines } = scrolling();
    const kit = viewOn(host, '%3', true, scrollLog);
    await paints(kit);
    kit.view.scroll(20, GRID);
    const before = lines().length;

    host.state = paneState({ scrollbackLines: 130 });
    kit.tick(2000);
    kit.view.receive(bytes('output'));
    await settle();
    host.state = paneState({ scrollbackLines: 140 });
    kit.tick(2000);
    kit.view.receive(bytes('more'));
    await settle();

    expect(lines().slice(before)).toEqual([
      'pane %3 scrollback 20 of 130 (output came, +30 lines)',
      'pane %3 scrollback 20 of 140 (output came, +10 lines)',
    ]);
  });

  it('says a Scrollback that shrank below where it is held back', async () => {
    const host = fakePane();
    const { scrollLog, lines } = scrolling();
    const kit = viewOn(host, '%3', true, scrollLog);
    await paints(kit);
    kit.view.scroll(50, GRID);
    const before = lines().length;

    host.state = paneState({ scrollbackLines: 30 });
    kit.tick(2000);
    kit.view.receive(bytes('clear'));
    await settle();

    expect(lines().slice(before)).toEqual(['pane %3 scrollback 50 of 30 (the Scrollback shrank under it)']);
  });

  it('says no output line at the live bottom', async () => {
    const host = fakePane();
    const { scrollLog, lines } = scrolling();
    const kit = viewOn(host, '%3', true, scrollLog);
    await paints(kit);

    host.state = paneState({ scrollbackLines: 130 });
    kit.tick(2000);
    kit.view.receive(bytes('output'));
    await settle();

    expect(lines()).toEqual([]);
  });

  it('says nothing while Scroll logging is off', async () => {
    const { scrollLog, lines } = scrolling(false);
    const kit = viewOn(fakePane(), '%3', true, scrollLog);
    await paints(kit);

    kit.view.scroll(20, GRID);
    kit.view.jumpToLatest();

    expect(lines()).toEqual([]);
  });
});

describe('a Pane drawn by the shared core', () => {
  function nativePane() {
    const host = fakePane();
    const kit = viewOn(host);
    const capture = jest.fn(async (_id: string, _tag: number, _grid: Grid, _cursor: boolean) => paneState());
    const bind = jest.fn();
    host.reader.captureNative = capture;
    host.reader.nativeSurface = bind;
    kit.screen.surface.nativeTag = () => 42;
    return { ...kit, host, capture, bind };
  }

  it('lets Swift draw the live screen and updates the state after output without moving bytes through the view', async () => {
    const kit = nativePane();
    await paints(kit);
    expect(kit.capture).toHaveBeenCalledWith('%0', 42, GRID, true);
    expect(kit.host.asked).toEqual([]);
    expect(kit.paints).toHaveLength(1);
    kit.view.activity();
    kit.tick(OUTPUT_SETTLE_MS);
    await settle();
    expect(kit.host.asked).toEqual(['state %0']);
    kit.view.setCursor(false);
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 42, true, false);
    expect(kit.written).toEqual([]);
  });

  it('freezes native output for Scrollback, Selection and suspension, then detaches on disposal', async () => {
    const kit = nativePane();
    await paints(kit);
    kit.view.scroll(3, GRID);
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 42, false, false);
    await settle();
    expect(shown(kit.written)).toContain('old');
    kit.view.jumpToLatest();
    await settle();
    expect(kit.capture).toHaveBeenCalledTimes(2);
    kit.view.beginSelection({ x: 1, y: 1 });
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 42, false, false);
    await settle();
    kit.view.endSelection();
    await settle();
    expect(kit.capture).toHaveBeenCalledTimes(3);
    kit.view.setPaused(true);
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 42, false, false);
    kit.view.setPaused(false);
    await settle();
    expect(kit.capture).toHaveBeenCalledTimes(4);
    kit.view.dispose();
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 0, false, false);
  });

  it('ignores a draw that a newer grid replaced and coalesces the waiting sizes', async () => {
    const kit = nativePane();
    let finish!: () => void;
    kit.capture.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(paneState()); }));
    await paints(kit);
    kit.view.reportGrid({ cols: 40, rows: 24 });
    kit.view.reportGrid({ cols: 37, rows: 22 });
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 42, false, false);
    finish();
    await settle();
    expect(kit.capture).toHaveBeenCalledTimes(2);
    expect(kit.capture).toHaveBeenLastCalledWith('%0', 42, { cols: 37, rows: 22 }, true);
    expect(kit.paints).toHaveLength(1);
  });

  it('keeps the resize warning off the Pane when the new grid follows the failed draw', async () => {
    const kit = nativePane();
    kit.capture.mockRejectedValueOnce(new SurfaceChanged());
    await paints(kit);
    kit.tick(3);
    kit.view.reportGrid({ cols: 38, rows: 29 });
    await settle();
    kit.tick(1000);
    expect(kit.paints).toHaveLength(1);
    expect(kit.capture).toHaveBeenCalledTimes(2);
    expect(kit.errors).toEqual([]);
  });

  it('keeps the resize warning off the Pane when a resync draws again before the retry', async () => {
    const kit = nativePane();
    kit.capture.mockRejectedValueOnce(new SurfaceChanged()).mockRejectedValueOnce(new SurfaceChanged());
    await paints(kit);
    kit.tick(400);
    kit.view.resync();
    await settle();
    expect(kit.capture).toHaveBeenCalledTimes(2);
    kit.tick(100);
    kit.view.reportGrid({ cols: 38, rows: 29 });
    await settle();
    expect(kit.paints).toHaveLength(1);
    expect(kit.errors).toEqual([]);
  });

  it('reports a Surface that still cannot draw after the retry', async () => {
    const kit = nativePane();
    kit.capture.mockRejectedValue(new SurfaceChanged());
    await paints(kit);
    expect(kit.errors).toEqual([]);
    kit.tick(1000);
    await settle();
    expect(kit.errors).toEqual([expect.any(SurfaceChanged)]);
  });

  it('retries at the time the core gives and stops when the Surface leaves', async () => {
    const kit = nativePane();
    kit.capture.mockRejectedValue({ retryAfterMs: 2000 });
    await paints(kit);
    kit.tick(1999);
    expect(kit.capture).toHaveBeenCalledTimes(1);
    kit.tick(1);
    await settle();
    expect(kit.capture).toHaveBeenCalledTimes(2);
    kit.view.setSurface(null);
    expect(kit.bind).toHaveBeenLastCalledWith('%0', 0, false, false);
    expect(kit.clock.pending()).toBe(0);
  });
});

describe('reading a Pane through a break', () => {
  const size = { cols: 80, rows: 3 };

  it('scrolls and copies locally and stops at the last seen line', async () => {
    const host = fakePane();
    host.screen = ['c', 'd', 'e'];
    host.scrollback = ['a', 'b', 'c'];
    const kit = viewOn(host);
    await paints(kit, size);
    kit.view.scroll(2, size);
    await settle();
    kit.view.detach();
    const reads = host.asked.length;
    kit.view.scroll(-1, size);
    expect(shown(kit.written.slice(-2))).toContain('b\r\nc\r\nd');
    expect(kit.view.beginSelection({ x: 0, y: 0 })).toBe(true);
    kit.view.scroll(100, size);
    expect(kit.positions.at(-1)?.back).toBe(2);
    expect(kit.screen.selections.at(-1)).toMatchObject({
      rows: { rows: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] },
    });
    expect(host.asked).toHaveLength(reads);
    expect(host.entered).toEqual([]);
  });

  it.each([
    ['distinct row', ['p', 'p', 'x', 'p', 'p', 'p', 'p', 'p'], 4],
    ['identical screens', ['p', 'x', 'p', 'p', 'p', 'x', 'p', 'p'], 1],
    ['deleted text', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 5],
  ] as const)('finds the same place with a full history and %s', async (_label, history, expected) => {
    const host = fakePane(paneState({ scrollbackLines: 5 }));
    host.scrollback = ['p', 'x', 'p'];
    const kit = viewOn(host);
    await paints(kit, size);
    kit.view.scroll(2, size);
    await settle();
    kit.view.detach();
    host.reader.captureScrollback = async (_id, start, end) => history.slice(5 + start, 6 + end).map(bytes);
    const onScroll = jest.fn();
    kit.view.reattach(host.reader, { onScroll });
    await settle();
    expect(onScroll).toHaveBeenLastCalledWith({ back: expected, scrollbackLines: 5 });
    expect(shown(kit.written.slice(-2))).toContain(history.slice(5 - expected, 8 - expected).join('\r\n'));
  });
});

it('keeps the Selection on the same words after 40 new lines rotate a full history', async () => {
  const size = { cols: 80, rows: 3 };
  const host = fakePane(paneState({ scrollbackLines: 60 }));
  const rows = Array.from({ length: 60 }, (_, i) => i === 56 ? 'chosen' : 'prompt');
  host.scrollback = rows;
  host.screen = ['prompt', 'prompt', 'prompt'];
  const kit = viewOn(host);
  await paints(kit, size);
  kit.view.scroll(5, size);
  await settle();
  kit.view.beginSelection({ x: 1, y: 1 });
  await settle();
  const first = kit.screen.selections.at(-1);
  expect(first).toMatchObject({ rows: { rows: [{ text: 'prompt' }, { text: 'chosen' }, { text: 'prompt' }], top: 55 } });
  kit.view.detach();
  host.scrollback = [...rows.slice(40), ...Array(40).fill('prompt')];
  host.reader.captureScrollback = async (_id, start, end) =>
    [...rows.slice(40), ...Array(43).fill('prompt')].slice(60 + start, 61 + end).map(bytes);
  const onScroll = jest.fn();
  kit.view.reattach(host.reader, { onScroll });
  await settle();
  expect(onScroll).toHaveBeenLastCalledWith({ back: 45, scrollbackLines: 60 });
  expect(kit.screen.selections.at(-1)).toMatchObject({ rows: { rows: [{ text: 'prompt' }, { text: 'chosen' }, { text: 'prompt' }], top: 55 }, press: null });
  expect(kit.screen.selections).not.toContain('ended');
});

describe('the last native output before a break', () => {
  const size = { cols: 80, rows: 3 };
  async function lastBurst() {
    const host = fakePane(paneState({ scrollbackLines: 5 }));
    const kit = viewOn(host);
    host.reader.captureNative = async () => paneState({ scrollbackLines: 5 });
    kit.screen.surface.nativeTag = () => 42;
    let finish!: () => void;
    const final = new Promise<[string, string]>((resolve) => {
      finish = () => resolve(['last\nburst\nhere', 'last\nburst\nhere']);
    });
    const read = jest.fn<Promise<[string, string]>, [number]>().mockResolvedValueOnce(['old', 'old']).mockReturnValue(final);
    kit.screen.surface.readRows = read;
    await paints(kit, size);
    kit.view.activity();
    kit.view.detach();
    return { kit, host, read, finish };
  }

  it('leaves the Surface in place and copies the last burst even while the read is pending', async () => {
    const { kit, host, read, finish } = await lastBurst();
    expect(read).toHaveBeenLastCalledWith(42);
    expect(kit.view.beginSelection({ x: 1, y: 1 })).toBe(true);
    expect(kit.screen.selections).toEqual([]);
    finish();
    await settle();
    expect(kit.screen.selections).toMatchObject([{ rows: { rows: [{ text: 'last' }, { text: 'burst' }, { text: 'here' }] } }]);
    kit.view.endSelection();
    expect(shown(kit.written)).toBe('<ESC>[?25l');
    expect(kit.view.scrolledBack()).toBe(false);
    expect(host.asked).toEqual([]);
  });

  it('waits for the local read before locating the final screen after reconnect', async () => {
    const { kit, host, finish } = await lastBurst();
    const onScroll = jest.fn();
    const history = ['a', 'b', 'c', 'last', 'burst', 'here', 'more', 'output'];
    host.reader.captureScrollback = async (_id, start, end) => history.slice(5 + start, 6 + end).map(bytes);
    kit.view.reattach(host.reader, { onScroll });
    await settle();
    expect(onScroll).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(onScroll).toHaveBeenLastCalledWith({ back: 2, scrollbackLines: 5 });
    expect(shown(kit.written)).toContain('last\r\nburst\r\nhere');
  });
});
