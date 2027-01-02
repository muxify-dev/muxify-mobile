import { SurfaceChanged } from './control-protocol';
import { silentLog, speakingAs, type Log } from '@/diagnostics/log';
import { silentScrollLog, type ScrollLog } from '@/diagnostics/scroll-log';
import type { Clock, Timer } from '@/lib/clock';
import { systemClock } from '@/lib/clock';
import { clickSequence, cursorKeys, LINES_PER_NOTCH, wheelSequence } from '@/lib/mouse-wheel';

import { SeenText, findScreen } from './seen-text';
import { linkInRows } from './row-links';
import { asciiBytes, clampBack, paintScreen, scrollbackRange } from './pane-screen';
import { KEYBOARD_PIN, movesKeyboardFlags } from '@/lib/terminal-input';
import type { PaneInput } from '@/outbox/outbox';
import type { KeyPress } from './key-press';
import type { SelectionRows } from './selection-rows';
import type { Grid, PaneState, SelectionCapture } from './tmux-client';

/**
 * The tmux read that a Selection needs failed, so the Selection ended before
 * it opened. The caller tells the person, whatever the cause: with no word
 * the long press looks as if it did nothing.
 */
export class SelectionCaptureFailed extends Error {
  constructor(readonly reason: unknown) {
    super('could not read the Pane for the Selection');
  }
}

/**
 * The slice of TmuxClient one Pane's view needs.
 *
 * Narrow on purpose: this is the whole of what showing a Pane involves, and
 * keeping it small keeps that visible.
 */
export interface PaneReader {
  captureNative?(paneId: string, tag: number, grid: Grid, cursor: boolean): Promise<PaneState | undefined>;
  nativeSurface?(paneId: string, tag: number, live: boolean, cursor: boolean): void;
  paneState(paneId: string): Promise<PaneState | undefined>;
  captureScreen(paneId: string, captured: () => void): Promise<{ state: PaneState | undefined; lines: Uint8Array[] }>;
  captureScrollback(paneId: string, startLine: number, endLine: number): Promise<Uint8Array[]>;
  captureSelection(paneId: string, startLine: number, endLine: number): Promise<SelectionCapture>;
}

/**
 * The Surface this Pane is painted on, as the view needs it.
 *
 * Two implementations and that is what justifies the seam: the
 * `expo-libghostty` view in production, and a recording fake in the tests
 * below. Bytes rather than base64 — the library's wire format is the adapter's
 * business, not this module's, and everything above here has always dealt in
 * bytes because a multi-byte character split across two reads survives byte
 * handling and does not survive text decoding.
 */
export interface PaneSurface {
  nativeTag?(): number | null;
  readRows?(tag: number): Promise<[string, string] | null>;
  write(bytes: Uint8Array): void;
  /**
   * Gives the Selection Layer the text of these rows, and says which line the
   * Surface's first row is. `press` is where a long press landed: the Layer
   * starts a Selection there, or offers Paste where there is no text.
   */
  showSelection(rows: SelectionRows, press: SurfacePoint | null): void;
  /** Closes the Selection Layer's selection. */
  endSelection(): void;
  /**
   * The long press that started the Selection, timed over the Surface by the
   * mouse layer, moved or lifted. The selection follows it by whole words.
   */
  followSelectionPress(point: SurfacePoint, lifted: boolean): void;
  /**
   * The URL of the link under a point, as the Surface finds links, or null.
   * Any scheme. The Surface writes nothing into the Pane to find it.
   */
  linkAt(point: SurfacePoint): Promise<string | null>;
}

/** A place on the Surface, in points from its top left. */
export interface SurfacePoint {
  x: number;
  y: number;
}

/** How far back through its Scrollback a Pane is being viewed. */
export interface ScrollPosition {
  /** Lines above the live bottom. Zero when live. */
  back: number;
  /** How long the Scrollback is, which is what tmux's `history-limit` allows. */
  scrollbackLines: number;
}

export interface PaneViewEvents {
  /** Where the Pane is in its Scrollback, or null at the live bottom. */
  onOlderUnavailable?: (blocked: boolean) => void;
  onScroll: (position: ScrollPosition | null) => void;
  /**
   * Whether the application in the Pane is asking for mouse events.
   *
   * The Terminal Screen needs this to decide what a tap means: a click to send
   * on, or the keyboard to raise. Nothing in the control protocol announces it
   * — an application turns mouse tracking on by writing an escape sequence to
   * its own screen — so it is read with the rest of the Pane's state and
   * reported when it changes.
   */
  onMouseTracking?: (wanted: boolean) => void;
  /**
   * The row of the Pane the keyboard must not cover, when it changes.
   *
   * What the Terminal Screen slides the Window by when the keyboard covers
   * part of it — see windowSlide. Read with the rest of the Pane's state,
   * because that is where tmux keeps it; nothing in the byte stream says where
   * the cursor ended up without parsing the stream, and parsing it is the
   * Surface's job. See rowInSight.
   */
  onRowInSight?: (row: number) => void;
  /** Whether the Pane uses the alternate screen, reported when it changes. */
  onAlternate?: (alternate: boolean) => void;
  /** A repaint landed on the Surface. What clears a line of trouble. */
  onPainted?: () => void;
  /** Something went wrong. Best effort; never fatal to the view. */
  onError?: (error: unknown) => void;
}

export interface PaneView {
  /** The Pane this view is for. Fixed at creation. */
  paneId(): string;
  /**
   * The Surface to paint on, or null when there is none.
   *
   * A view outlives its Surface: the Terminal Screen unmounts on Home and
   * mounts again on return while the Attach, and the views it holds, stay up.
   * Losing one stops every write; gaining one starts a fresh resync, exactly
   * as a first paint does, because the capture on return is the truth.
   */
  setSurface(surface: PaneSurface | null): void;
  /**
   * A grid the Surface reported.
   *
   * Told rather than asked, and painted at every time: the Surface speaks once
   * per grid per surface underneath it, so a report is always news — a new
   * size, or the same size on a surface the library has rebuilt blank.
   */
  reportGrid(grid: Grid): void;
  /**
   * Whether this Pane may draw a cursor: it is the active Pane and Typing is
   * open. The Attach decides both and tells the view when either changes.
   *
   * The view adds two facts of its own. It shows the cursor only once it has
   * painted the Surface it holds, and only where the program in the Pane shows
   * it. A cursor anywhere else reads as a place to type that does not take keys.
   */
  setCursor(shown: boolean): void;
  /**
   * Whether the app is in the background.
   *
   * A suspended app draws nothing: output is dropped rather than written, and
   * no repaint is scheduled. Coming back resyncs, because what arrived while
   * nobody was looking is not worth replaying — the capture is.
   */
  setPaused(paused: boolean): void;
  /** Output arrived. Refresh the Pane state without passing the bytes to JavaScript. */
  activity(): void;
  /** Bytes tmux pushed for an untagged Surface. */
  receive(bytes: Uint8Array): void;
  /** Bytes the user typed. */
  type(bytes: Uint8Array): void;
  /**
   * One key by tmux's name for it: `Up`, `Escape`, `Tab`, `C-c`, `M-b`.
   *
   * The Key Row's path. A name rather than the bytes for it, because which
   * bytes are right depends on what the Pane is running — see sendKeyCommand.
   */
  press(key: string | KeyPress): void;
  /**
   * One key that must reach the Pane wherever the user looks. It leaves the
   * Scrollback first, where `press` would spend itself doing that. For a key
   * that does not come from the Pane's own screen, such as Stop in the Chat
   * View, whose user cannot see the Scrollback at all.
   */
  pressNow(key: string | KeyPress): void;
  /**
   * A scroll gesture, in whole lines. Positive is back into the past. The grid
   * is only for the coordinates a wheel event has to carry.
   *
   * Lines rather than wheel notches, because a finger is not a wheel. A notch
   * is five lines, so a drag measured in notches moved the Scrollback in
   * five-line jumps however smoothly the finger travelled — and a flick
   * coasting to a stop stepped rather than slowed. What a line becomes for the
   * Pane being looked at is this view's business: a position in the
   * Scrollback, a cursor key, or a fraction of a notch of the wheel.
   */
  scroll(lines: number, grid: Grid): void;
  /**
   * A tap at one cell, 1-based as SGR counts them.
   *
   * Answers whether it was sent as a click. `false` means the application is
   * not listening for the mouse and the tap belongs to whoever asked — on a
   * phone, to the keyboard.
   */
  click(column: number, row: number): boolean;
  /**
   * The URL of the link under a point of the Surface, or null. Asked before a
   * tap goes to the application as a click: a link is the phone's to open, and
   * the application gets no click. The Scrollback has links too, and they are
   * found where they are drawn. Null while a Selection holds the Pane.
   *
   * The cell is the point's own, 1-based as a click has it. It is for a Pane whose program listens for
   * the mouse, where the Surface cannot answer and the row is read from tmux.
   */
  linkAt(point: SurfacePoint, column: number, row: number): Promise<string | null>;
  /** Back to the live bottom, and a repaint to prove it. */
  jumpToLatest(): void;
  /**
   * Repaints from a fresh capture. For a Window that changed size: what is on
   * the Surface was drawn for the old width, and output alone does not redraw
   * all of it.
   */
  resync(): void;
  /**
   * Whether the Surface is showing the past rather than the present.
   *
   * What a tap means depends on it: a tap on a Pane that has been dragged back
   * spends itself returning to the bottom, and is not the tap that also wanted
   * the keyboard.
   */
  scrolledBack(): boolean;
  /**
   * A long press on the Surface: the Pane freezes and its text goes to the
   * Selection Layer.
   *
   * Frozen means output is dropped, as it is in the Scrollback, and each paint
   * comes from the capture that also gives the text. So the rows the Layer
   * selects are the rows on the Surface. A drag still moves a frozen Pane
   * through its Scrollback, and each new position gives the Layer its rows.
   * See ADR 0014.
   *
   * Answers whether the Pane froze. False for a Pane with no painted Surface,
   * and for one that a Selection holds already.
   */
  beginSelection(press: SurfacePoint): boolean;
  /** The finger that began the Selection, held over the mouse layer, moved or lifted. */
  followSelectionPress(point: SurfacePoint, lifted: boolean): void;
  /** The Selection is over: the Layer closes, and the Pane is live again. */
  endSelection(): void;
  /** Release the Connection and keep the Surface, its grid and the Scrollback position. */
  detach(): void;
  /** Paint the same Pane through a new Connection. */
  reattach(reader: PaneReader, events: PaneViewEvents): void;
  /**
   * Nothing more is wanted from this view. Hides the cursor on the Surface,
   * which keeps its last content, and releases it.
   */
  dispose(): void;
}

/**
 * How long a reading of what the Pane is doing stays good enough to route a
 * scroll by. A drag that follows `less` starting should be routed by the
 * second notch, not the second drag.
 */
const STATE_STALE_MS = 1500;

/** How many rows on each side of a tapped row a link that tmux wrapped can go on in. */
const WRAP_REACH = 4;
/** A drag through the Scrollback makes at most one Scroll logging line in this time. */
const USER_SCROLL_LINE_EVERY_MS = 1000;
/** Output that comes while the Scrollback is held back makes at most one Scroll logging line in this time. */
const OUTPUT_SCROLL_LINE_EVERY_MS = 1000;

/** DECTCEM: the only way to hide ghostty's cursor, which has no prop for it. */
const HIDE_CURSOR = asciiBytes('\u001b[?25l');
const SHOW_CURSOR = asciiBytes('\u001b[?25h');

/**
 * How long a Pane has to stay quiet before it is read one last time.
 *
 * Long enough that output arriving in chunks is one burst rather than a dozen,
 * short enough that a cursor carried under the keyboard is followed before the
 * eye has finished looking for it. A judgment, not a measurement; see
 * readWhenSettled.
 */
export const OUTPUT_SETTLE_MS = 300;

/** How long after a failed draw the Pane draws again. A Surface that misses one grid for this long is a problem to tell the user. */
const DRAW_RETRY_MS = 1000;

/**
 * One Pane, on the Surface it is painted on.
 *
 * Owns four things that used to be spread between the Terminal Screen and
 * tmux's own state: the repaint that makes an Attach show something, the
 * stream of output after it, what a drag does, and — the reason this module
 * was deepened — *when it may paint at all*.
 *
 * **Both halves are needed and neither can be waited for.** A Surface arrives
 * as a ref and reports a grid, in either order: one Pane of a split had its
 * grid before its ref and so was never painted at all. So the view takes both
 * as facts and paints the moment it has both.
 *
 * **Every grid report is a reason to paint.** The Surface reports once per
 * distinct grid *per surface underneath it*, and a surface the library has
 * rebuilt at the same size is a blank one — so a report of the grid already
 * painted at is not a repeat, it is news that the picture is gone. There used
 * to be a wait here as well, a quarter of a second after mounting before the
 * first write, measured against a Surface that dropped what was written to it
 * too early. The Surface holds those bytes itself now, so the wait — and the
 * pre-layout grid it was quietly also protecting against — is gone with it.
 *
 * **Attaching shows the Pane as it is.** tmux reads the cursor and screen on
 * one command line. The screen includes output before the capture reply.
 * The Surface gets the screen first and then output after that reply.
 *
 * **Scrolling borrows nothing.** tmux's copy-mode is not involved and the
 * `mouse` option is never set. On the normal screen the Scrollback comes from
 * `capture-pane` over a range of it and is painted here; on the alternate
 * screen the gesture becomes input and the application scrolls itself, exactly
 * as it would under any terminal.
 *
 * **A cursor only where keys go.** Told whether it may show one, the view
 * hides or shows its cursor and keeps it hidden after every chunk — an
 * unattended Pane is still running something, and anything that redraws ends
 * by asking for the cursor back. A new Surface is told to hide it at once, so
 * ghostty's own cursor at 1;1 never shows before the first paint, and a
 * Surface let go keeps its content without one.
 */
export function createPaneView(
  paneId: string,
  initialReader: PaneReader,
  /** What the view types. A paste does not come from the Surface. */
  input: Pick<PaneInput, 'type' | 'press'>,
  initialEvents: PaneViewEvents,
  options: {
    clock?: Clock; log?: Log; scrollLog?: ScrollLog;
    /** A tmux screen over the Panes, which takes the drags while it is open. */
    cover?: { isOpen(): boolean; scroll(lines: number): boolean };
  } = {},
): PaneView {
  const clock = options.clock ?? systemClock;
  const say = speakingAs(options.log ?? silentLog, `pane ${paneId}`);
  const scrollLog = options.scrollLog ?? silentScrollLog;
  let lastUserScrollLine = -Infinity;
  let lastOutputScrollLine = -Infinity;

  // A late reply belongs to the binding that asked for it, even if the Surface stayed.
  type Binding = { reader: PaneReader; events: PaneViewEvents };
  let binding: Binding | null = { reader: initialReader, events: initialEvents };
  let disposed = false;
  let paused = false;

  /** Where the bytes go, or null while this Pane has no Surface. */
  let surface: PaneSurface | null = null;
  /**
   * Whether output has already been dropped for want of a Surface, so the Log
   * hears about a stretch of dropping once rather than once per chunk.
   */
  let droppedWithoutSurface = false;
  /**
   * A repaint belongs to one Surface on one Connection. Either can change
   * before the capture returns.
   */
  let generation = 0;
  /** The one reading taken after a burst of output stops; see readWhenSettled. */
  let settleTimer: Timer | null = null;

  /** The grid the Surface last reported. */
  let grid: Grid | null = null;
  let rows = 24;

  /** What the Pane was last seen doing, and when that was read. */
  let state: PaneState | undefined;
  let stateReadAt = 0;
  /**
   * The last value reported, so the Screen hears only about changes — and
   * false to begin with, because "no mouse tracking" is the state every Pane
   * starts in and is not news.
   */
  let reportedMouse = false;
  /** The row in sight last reported, so only a move is announced. */
  let reportedRow: number | null = null;
  let reportedAlternate: boolean | undefined;

  /** How far above the live bottom the Surface is showing. */
  let back = 0;
  let paintedBack = 0;
  const seen = new SeenText();
  let local = initialEvents;
  let restoring = false;

  function paintKept(repaint = true): void {
    if (!surface || paused || !grid) return;
    const kept = seen.read(back, rows);
    if (!kept.length) return;
    if (repaint) write(paintScreen({ lines: kept.map((row) => row.paint), alternate: state?.alternate ?? false }));
    paintedBack = back;
    if (selection) {
      const history = selection.known?.history ?? state?.scrollbackLines ?? back;
      const top = history - back;
      const copies = kept.map(({ copy }, i) => ({ ...copy, line: top + i }));
      surface.showSelection({ rows: copies, top }, selection.press);
      selection.press = null;
      selection.known = {
        first: Math.min(selection.known?.first ?? top, top),
        last: Math.max(selection.known?.last ?? top, top + copies.length - 1),
        history,
      };
    }
    announce();
  }

  // The main queue reads Ghostty after it drains the last output. No Host read
  // can answer for the last burst if the link failed before that burst settled.
  let finalRead: Promise<void> | null = null;
  let snapshot = 0;
  async function rememberLive(): Promise<void> {
    const tag = surface?.nativeTag?.();
    if (!tag || !surface?.readRows || !grid || paintedBack || !painted || selection) return;
    const size = grid;
    const request = ++snapshot;
    try {
      const viewport = await surface.readRows(tag);
      if (!viewport || request !== snapshot || disposed || paintedBack) return;
      seen.viewport(viewport, size.cols, size.rows);
    } catch {
      // The Surface may have left before its last read. Keep its previous copy.
    }
  }

  async function restore(reader: PaneReader): Promise<void> {
    const screen = seen.read(back, rows).map(({ copy }) => copy.text);
    if (!screen.length || state?.alternate) return;
    const mine = generation;
    const next = await reader.paneState(paneId);
    if (mine !== generation || !next || next.alternate) return;
    readState(next);
    // Each batch overlaps the next by a screen so a match can cross the boundary.
    let best: number | null = null;
    for (let start = 0; start <= next.scrollbackLines; start += 2000) {
      const oldest = Math.min(next.scrollbackLines, start + 1999);
      const lines = await reader.captureScrollback(paneId, -oldest, screen.length - 1 - start);
      if (mine !== generation || wanted) return;
      const found = findScreen(screen, lines, oldest, back);
      if (found !== null && (best === null || Math.abs(found - back) < Math.abs(best - back))) best = found;
      if (best !== null && oldest >= back + Math.abs(best - back)) break;
    }
    if (best === null) {
      seen.clear();
      back = next.scrollbackLines;
    } else {
      if (selection?.known) {
        // The iOS handles use the old line numbers, even when tmux rotates its history.
        selection.known.history += best - back;
        selection.offset = selection.known.history - next.scrollbackLines;
      }
      seen.shift(best - back);
      back = best;
    }
  }

  /**
   * Lines scrolled on the alternate screen that have not yet made a notch.
   *
   * A wheel has notches and a finger does not. Dropping the remainder would
   * mean a slow drag over `less` moving nothing at all, and a flick's last
   * frames — which are the small ones — counting for nothing.
   */
  let wheelCarry = 0;

  /** Output held until the screen tells us which bytes it includes. */
  let held: Uint8Array[] | null = null;

  let retry: Timer | null = null;
  /** The grid that the Surface has not drawn since `at`. */
  let missed: { grid: Grid; at: number } | null = null;

  /** A repaint in flight, and the position asked for behind it. */
  let painting = false;
  let wanted = false;

  /** What the Attach last said: whether this Pane may draw a cursor. See setCursor. */
  let cursorWanted = false;
  /** Whether a live repaint has landed on the Surface held now. */
  let painted = false;

  /** Whether the cursor is drawn, unless the program in the Pane hides it. */
  const cursorShown = () => cursorWanted && painted;

  /**
   * The Selection that holds this Pane frozen, or null.
   *
   * `press` is the long press that has not reached the Selection Layer yet.
   * `known` is the run of lines the Layer has the text of, and how long the
   * Scrollback was when the last of them was read. `askedAt` is when the long
   * press asked for it, for the Log.
   */
  let selection: {
    press: SurfacePoint | null;
    askedAt: number;
    offset: number;
    known: { first: number; last: number; history: number } | null;
  } | null = null;

  function direct(): boolean {
    return !!surface?.nativeTag && !!binding?.reader.captureNative;
  }

  function suspendNative(detach = false): void {
    clock.cancel(retry);
    retry = null;
    if (direct()) binding?.reader.nativeSurface?.(paneId, detach ? 0 : (surface?.nativeTag?.() ?? 0), false, false);
  }

  function detach(): void {
    if (!binding) return;
    suspendNative(true);
    if (!disposed && surface?.readRows && painted && !paintedBack && !selection) {
      const read = rememberLive();
      finalRead = read;
      void read.then(() => {
        if (finalRead === read) finalRead = null;
        if (!binding && selection?.press) paintKept(false);
      });
    }
    if (!direct() || painted) surface?.write(HIDE_CURSOR);
    clock.cancel(settleTimer);
    settleTimer = null;
    binding = null;
    restoring = false;
    back = paintedBack;
    if (selection?.press) paintKept(false);
    generation += 1;
    painting = false;
    wanted = false;
    held = null;
    painted = false;
    missed = null;
    wheelCarry = 0;
  }

  function reattach(reader: PaneReader, events: PaneViewEvents): void {
    if (disposed) return;
    detach();
    binding = { reader, events };
    local = events;
    restoring = true;
    stateReadAt = -Infinity;
    reportedMouse = false;
    reportedAlternate = undefined;
    reportedRow = null;
    armPaint();
  }

  function activity(): void {
    if (!binding || paused || selection) return;
    refreshState();
    readWhenSettled();
  }

  function report(source: Binding, error: unknown): void {
    if (binding === source) source.events.onError?.(error);
  }

  /** The one way anything reaches the Surface. */
  function write(bytes: Uint8Array): void {
    if (disposed || paused) return;
    if (surface === null) {
      if (!droppedWithoutSurface) say(`dropping output: no Surface (${bytes.length} bytes first)`);
      droppedWithoutSurface = true;
      return;
    }
    surface.write(bytes);
    if (movesKeyboardFlags(bytes)) surface.write(KEYBOARD_PIN);
  }

  /**
   * Pane output, with the cursor kept down if this Pane is not the one being
   * typed into.
   *
   * Telling the Surface once is not enough. An unattended Pane is still
   * running something, and anything that redraws ends its redraw by asking for
   * the cursor back — a TUI, a shell drawing its prompt, `clear`. So the
   * answer is repeated after every chunk rather than given once, which is what
   * makes "one cursor, in the Pane with the keyboard" hold over time rather
   * than only at the moment the Pane changed.
   */
  function writeOutput(bytes: Uint8Array): void {
    write(bytes);
    if (!cursorShown()) write(HIDE_CURSOR);
  }

  function announce(): void {
    if (disposed) return;
    local.onScroll(back === 0 ? null : { back, scrollbackLines: state?.scrollbackLines ?? back });
  }

  function announceMouse(): void {
    const asked = state?.wantsMouse ?? false;
    if (disposed || asked === reportedMouse) return;
    reportedMouse = asked;
    binding?.events.onMouseTracking?.(asked);
  }

  function announceAlternate(): void {
    if (disposed || !state || state.alternate === reportedAlternate) return;
    reportedAlternate = state.alternate;
    binding?.events.onAlternate?.(state.alternate);
  }

  function announceRowInSight(): void {
    if (disposed || !state) return;
    const row = rowInSight(state);
    if (row === reportedRow) return;
    reportedRow = row;
    say(`row in sight ${row}`);
    binding?.events.onRowInSight?.(row);
  }

  /**
   * Takes a reading of the Pane. `back` counts lines from the live bottom, so
   * output that lengthens the Scrollback moves what the user holds in view, and
   * a Scrollback that shrank takes the place away: the Log says both.
   */
  function learn(next: PaneState): void {
    const was = state?.scrollbackLines ?? next.scrollbackLines;
    state = next;
    if (back === 0) return;
    const lines = next.scrollbackLines;
    // Only a line: the view keeps `back` as it was, and the next scroll clamps it.
    if (lines < was && back > lines) {
      if (scrollLog.on()) scrollLog.say(`pane ${paneId} scrollback ${back} of ${lines} (the Scrollback shrank under it)`);
    } else if (lines > was && scrollLog.on() && clock.now() - lastOutputScrollLine >= OUTPUT_SCROLL_LINE_EVERY_MS) {
      lastOutputScrollLine = clock.now();
      scrollLog.say(`pane ${paneId} scrollback ${back} of ${lines} (output came, +${lines - was} lines)`);
    }
  }

  /**
   * Reads what the Pane is doing, but no more often than it can change in a
   * way that matters. A Control Command per frame of a drag is what made
   * dragging feel like it was catching on something.
   *
   * `force` is for the one reading taken *after* the output stops; see
   * readWhenSettled for why the throttled ones are not enough on their own.
   */
  function refreshState(force = false): void {
    const source = binding;
    if (!source) return;
    if (!force && clock.now() - stateReadAt < STATE_STALE_MS) return;
    stateReadAt = clock.now();
    void source.reader
      .paneState(paneId)
      .then((next) => {
        if (binding !== source || !next) return;
        learn(next);
        announce();
        announceMouse();
        announceRowInSight();
        announceAlternate();
      })
      .catch((error) => report(source, error));
  }

  /**
   * Reads the Pane once more when its output stops.
   *
   * The throttled readings above are all taken *before* the chunk that
   * prompted them is written, so the last one of a burst describes the Pane as
   * it was before the burst finished — and with nothing arriving afterwards,
   * nothing ever asks again. Harmless for mouse tracking, which a burst does
   * not change; not harmless for the cursor, which is exactly what a burst
   * moves. Thirty lines of output would carry the cursor under the keyboard,
   * and the Window would not follow it until the next thing the Pane printed.
   *
   * Restarted by every chunk, so a chatty Pane costs one extra Control Command
   * when it finally stops rather than one per chunk.
   */
  function readWhenSettled(): void {
    clock.cancel(settleTimer);
    settleTimer = clock.after(OUTPUT_SETTLE_MS, () => {
      settleTimer = null;
      if (!disposed && !paused) {
        refreshState(true);
        void rememberLive();
      }
    });
  }

  /**
   * Paints a frozen Pane and gives the Selection Layer the text of the paint.
   *
   * The capture reaches as far as the lines the Layer already has, so a flick
   * past a whole screen leaves no lines without text between two it can
   * select.
   */
  async function repaintFrozen(reader: PaneReader, held: NonNullable<typeof selection>): Promise<void> {
    const mine = generation;
    const view = scrollbackRange(back, rows);
    const known = held.known;
    const below = known ? known.last - known.history + 1 : view.start;
    const above = known ? known.first - known.history - 1 : view.end;
    const start = Math.min(view.start, below);
    const end = Math.max(view.end, above);
    let shot: SelectionCapture;
    try {
      shot = await reader.captureSelection(paneId, start, end);
    } catch (error) {
      if (mine === generation && selection === held) endSelection();
      throw new SelectionCaptureFailed(error);
    }
    if (disposed || mine !== generation || selection !== held) return;

    const skipped = view.start - start;
    write(
      paintScreen({
        lines: shot.lines.slice(skipped, skipped + view.end - view.start + 1),
        alternate: state?.alternate ?? false,
      }),
    );
    const captured = shot.rows(grid?.cols ?? state?.width ?? 80);
    const top = shot.top + held.offset;
    if (held.offset) for (const row of captured) row.line += held.offset;
    seen.add(-start, shot.lines, grid?.cols ?? 80, captured);
    paintedBack = -view.start;
    const last = top + captured.length - 1;
    held.known = {
      first: Math.min(known?.first ?? top, top),
      last: Math.max(known?.last ?? last, last),
      history: top - start,
    };
    const press = held.press;
    held.press = null;
    surface?.showSelection({ top: top + skipped, rows: captured }, press);
    const first = press !== null;
    say(`painted ${captured.length} lines for the Selection, ${back} back${first ? `, ${Math.round(clock.now() - held.askedAt)} ms after the press` : ''}`);
    announce();
  }

  function readState(next: PaneState | undefined): void {
    if (!next) return;
    learn(next);
    stateReadAt = clock.now();
    announceMouse();
    announceRowInSight();
    announceAlternate();
  }

  async function paintNative(view: PaneSurface, size: Grid, capture: NonNullable<PaneReader['captureNative']>): Promise<void> {
    const source = binding;
    const current = () => binding === source && !paused && !selection && !back && surface === view && grid === size && !wanted;
    let next: PaneState | undefined;
    try {
      const tag = view.nativeTag?.();
      if (!tag) throw new SurfaceChanged();
      next = await capture(paneId, tag, size, cursorWanted);
    } catch (error) {
      if (!current()) return;
      const delay = error && typeof error === 'object' && 'retryAfterMs' in error ? error.retryAfterMs : null;
      retry = clock.after(typeof delay === 'number' && delay > 0 ? delay : DRAW_RETRY_MS, () => {
        retry = null;
        if (current()) armPaint();
      });
      if (error instanceof SurfaceChanged) {
        if (missed?.grid !== size) missed = { grid: size, at: clock.now() };
        // A resync can draw again before the retry. That miss does not tell the user of a problem yet.
        if (clock.now() - missed.at < DRAW_RETRY_MS) return;
      }
      throw error;
    }
    if (!current()) return;
    missed = null;
    readState(next);
    painted = true;
    paintedBack = 0;
    void rememberLive();
    binding?.events.onPainted?.();
    announce();
  }

  /** Paints whatever the Pane should be showing right now. */
  async function repaint(reader: PaneReader): Promise<void> {
    const mine = generation;
    if (surface === null || paused) return;
    if (restoring) {
      try {
        if (finalRead) await finalRead;
        if (mine !== generation) return;
        await restore(reader);
      } finally {
        if (mine === generation && !wanted) restoring = false;
      }
      if (mine !== generation || wanted || paused) return;
    }

    if (selection) {
      await repaintFrozen(reader, selection);
      return;
    }

    if (back > 0) {
      const requested = back;
      const { start, end } = scrollbackRange(requested, rows);
      const lines = await reader.captureScrollback(paneId, start, end);
      if (disposed || mine !== generation) return;
      seen.add(requested, lines, grid?.cols ?? 80);
      paintedBack = requested;
      // No cursor: a view of the Scrollback has none in it, and one parked in
      // the middle of old output reads as a prompt that is not there.
      write(paintScreen({ lines, alternate: false }));
      say(`painted Scrollback ${back} back, ${lines.length} lines`);
      announce();
      return;
    }

    if (surface.nativeTag && reader.captureNative) {
      if (grid) await paintNative(surface, grid, reader.captureNative.bind(reader));
      return;
    }

    // This repaint's own buffer, not merely "the" buffer: two repaints can
    // overlap when a Surface is swapped twice quickly, and the first one
    // finishing must not release the second one's held output.
    const buffer: Uint8Array[] = [];
    held = buffer;
    try {
      const { state: next, lines } = await reader.captureScreen(paneId, () => {
        // The screen includes all output up to its reply. Later bytes can arrive before await resumes.
        buffer.length = 0;
      });
      if (disposed || mine !== generation) {
        say(`repaint discarded: the Surface changed while the capture was out`);
        return;
      }
      readState(next);
      seen.add(0, lines, grid?.cols ?? 80);
      paintedBack = 0;
      write(
        paintScreen({
          lines,
          alternate: next?.alternate ?? false,
          // Where it is, and whether it is drawn, are two different questions:
          // an unattended Pane's cursor still moves with its output.
          cursor: next ? { column: next.cursorColumn, row: next.cursorRow } : undefined,
          cursorVisible: cursorWanted && (next?.cursorShown ?? true),
        }),
      );
      if (!paused) painted = true;
      say(
        `painted ${lines.length} lines at ${rows} rows` +
          (next
            ? `, cursor ${next.cursorColumn},${next.cursorRow}${next.alternate ? ', alternate screen' : ''}`
            : ', Pane state unread') +
          (paused ? ', while paused' : ''),
      );
      if (!paused) binding?.events.onPainted?.();
    } finally {
      // Written after the repaint and in the order it arrived, so the last
      // second of the Pane's life lands on top of it rather than under it.
      if (held === buffer) held = null;
      if (!disposed && mine === generation) {
        if (buffer.length > 0) say(`wrote ${buffer.length} chunks held during the repaint`);
        for (const bytes of buffer) writeOutput(bytes);
      }
    }
    announce();
  }

  /**
   * Repaints, with the newest position winning.
   *
   * A flick asks for a dozen positions before the first capture is back. Only
   * the last one is worth painting, and the round trip is the debounce — so a
   * slow Host coalesces harder and a fast one barely at all.
   */
  function schedule(): void {
    const source = binding;
    if (!source) return paintKept();
    if (selection || back || painting || retry !== null) suspendNative();
    if (painting) {
      wanted = true;
      return;
    }
    painting = true;
    void repaint(source.reader)
      .catch((error) => report(source, error))
      .finally(() => {
        if (binding !== source) return;
        painting = false;
        if (!wanted) return;
        wanted = false;
        if (!disposed) schedule();
      });
  }

  /**
   * Paints as soon as it is allowed to, and not before.
   *
   * Allowed means a Surface and a grid, and nothing else: whichever of the two
   * arrives last does the painting, and a grid arriving again paints again.
   * See schedule for why two of these in quick succession cost one capture
   * and a follow-up rather than two in flight.
   */
  function armPaint(): void {
    if (disposed || paused || surface === null || grid === null) {
      say(
        `not painting yet: ${
          disposed ? 'disposed' : paused ? 'paused' : surface === null ? 'no Surface' : 'no grid'
        }`,
      );
      return;
    }
    rows = Math.max(1, Math.floor(grid.rows));
    say(`repainting at ${grid.cols}x${grid.rows}`);
    schedule();
  }

  function endSelection(): void {
    if (!selection) return;
    selection = null;
    say('Selection ended');
    surface?.endSelection();
    if (binding) schedule();
  }

  /** `who` is what moved the view to the bottom: the Scrollback's jump, for Scroll logging. */
  function jumpToLatest(who: string): void {
    if (back === 0) return;
    if (scrollLog.on()) scrollLog.say(`pane ${paneId} scrollback ${back} → 0 (${who})`);
    if (!binding && !seen.read(0, 1).length) return;
    local.onOlderUnavailable?.(false);
    back = 0;
    schedule();
  }

  function type(bytes: Uint8Array): void {
    if (disposed || bytes.length === 0) return;
    // Nobody types into the past on purpose. The key spends itself getting
    // back to the bottom and is not forwarded: it would otherwise land in a
    // Pane the user is not looking at.
    if (back > 0) {
      jumpToLatest('typed key');
      return;
    }
    input.type(bytes);
  }

  /**
   * One named key, from the Key Row.
   *
   * Same rule as typing about the Scrollback: a key pressed while looking at
   * the past spends itself getting back to the present.
   */
  function press(key: string | KeyPress): void {
    if (disposed) return;
    if (back > 0) {
      jumpToLatest('key row');
      return;
    }
    input.press(key);
  }

  function pressNow(key: string | KeyPress): void {
    if (disposed) return;
    jumpToLatest('key row');
    input.press(key);
  }

  return {
    paneId: () => paneId,

    setSurface(next: PaneSurface | null): void {
      if (disposed || next === surface) return;
      // Everything in flight for the Surface that is going belongs to it — and
      // so does the grid it reported. The next Surface reports its own, and
      // is painted then; a grid that arrived before there was any Surface is
      // for the one about to arrive, and is kept.
      suspendNative(true);
      generation += 1;
      // The Selection was on the Surface that is going.
      selection = null;
      if (surface !== null) grid = null;
      surface = next;
      held = null;
      droppedWithoutSurface = false;
      painted = false;
      // A Surface arrives blank, so what it is showing is nothing rather than
      // wherever the last one had been dragged back to.
      if (binding && !restoring) {
        if (back > 0 && scrollLog.on()) scrollLog.say(`pane ${paneId} scrollback ${back} → 0 (surface replaced)`);
        back = 0;
      }
      if (next === null) {
        say('Surface left');
        return;
      }
      say('Surface arrived');
      // Straight to the Surface, paused or not: a Surface shows ghostty's own
      // cursor at 1;1 until something says otherwise.
      if (!direct()) next.write(HIDE_CURSOR);
      armPaint();
    },

    reportGrid(next: Grid): void {
      if (disposed) return;
      say(`grid ${next.cols}x${next.rows} reported`);
      grid = { cols: next.cols, rows: next.rows };
      // A later grid is a resize, and the same grid again is a Surface that
      // has been rebuilt blank underneath — see the docblock. Either way the
      // capture is what makes the Pane right, and the rows are what a
      // Scrollback capture is cut to. tmux redraws what it resizes, so for a
      // resize the bytes are on their way as well; the capture lands on top.
      armPaint();
    },

    setCursor(shown: boolean): void {
      if (disposed || shown === cursorWanted) return;
      cursorWanted = shown;
      if (direct()) {
        const tag = surface?.nativeTag?.();
        if (tag && grid && !paused && !selection && !back && !wanted && retry === null) {
          binding?.reader.nativeSurface?.(paneId, tag, true, shown && state?.cursorShown !== false);
        }
        return;
      }
      // Not painted yet: the Surface was told to hide it when it arrived, and
      // the first paint shows it if it is wanted by then.
      if (!painted) {
        say(`cursor ${shown ? 'wanted, shown at the first paint' : 'not wanted'}`);
        return;
      }
      // Shown only if the application shows it: one that hid its cursor would
      // otherwise get a second one back the moment its Pane took the keyboard.
      const shows = shown && state?.cursorShown !== false;
      say(shown ? `cursor ${shows ? 'shown' : 'left hidden, as the application has it'}` : 'cursor hidden');
      write(shows ? SHOW_CURSOR : HIDE_CURSOR);
    },

    setPaused(next: boolean): void {
      if (disposed || next === paused) return;
      paused = next;
      say(next ? 'paused' : 'resumed');
      if (next) {
        suspendNative();
        clock.cancel(settleTimer);
        settleTimer = null;
        return;
      }
      // What arrived while nobody was looking is not worth replaying; the
      // capture is the truth, exactly as it is after any resync.
      armPaint();
    },

    resync(): void {
      if (disposed) return;
      say('resync asked for');
      armPaint();
    },

    activity,

    receive(bytes: Uint8Array): void {
      if (!binding || paused || direct() || restoring) return;
      if (held !== null) {
        held.push(bytes);
        return;
      }
      // Dropped while a Selection holds the Pane: the rows on the Surface are
      // the rows the Selection Layer has the text of, and tmux has the rest.
      if (selection) return;
      // Output is the only sign that what the Pane is running may have
      // changed — starting `vim` or Claude Code turns mouse tracking on by
      // writing to its own screen, and no notification says so. Throttled to
      // the same staleness as a drag's, so a chatty Pane costs one command a
      // second and a quiet one costs nothing.
      activity();

      // Dropped rather than written while the Pane is scrolled away: the
      // Surface is showing the past, and tmux is holding the present.
      if (back > 0) return;
      writeOutput(bytes);
    },

    click(column: number, row: number): boolean {
      if (!binding || selection) return false;
      // Only an application that asked for the mouse can do anything with a
      // click; sending one to a shell would paste a `[<0;…M` into the prompt.
      if (!state?.wantsMouse) return false;
      // A tap while scrolled back means the screen under the finger is not the
      // screen the application has, so the click would land somewhere else
      // entirely. Going back to the bottom is what the tap gets to mean.
      if (back > 0) {
        jumpToLatest('tap');
        return true;
      }
      input.type(asciiBytes(clickSequence(column, row)), true);
      return true;
    },

    async linkAt(point: SurfacePoint, column: number, row: number): Promise<string | null> {
      const source = binding;
      if (!source || selection || surface === null) return null;
      // A Surface whose program listens for the mouse cannot see links, and a
      // query there could report a mouse move to the program, so the row is
      // read from tmux instead, with a few rows on each side: a URL that tmux
      // wrapped goes on in them.
      if (!state?.wantsMouse) return surface.linkAt(point);
      const line = scrollbackRange(back, rows).start + row - 1;
      const { width, scrollbackLines } = state;
      const start = Math.max(line - WRAP_REACH, -scrollbackLines);
      const shot = await source.reader.captureSelection(paneId, start, line + WRAP_REACH);
      if (binding !== source || selection) return null;
      const wraps = shot.rows(width).map((captured) => captured.wraps);
      return linkInRows(shot.lines, wraps, line - start, column - 1);
    },

    type,
    press,
    pressNow,
    jumpToLatest: () => jumpToLatest('jump to latest'),
    scrolledBack: () => back > 0,

    beginSelection(press: SurfacePoint): boolean {
      const refused = disposed ? 'the view is gone' : options.cover?.isOpen() ? 'a tmux screen covers the Pane' : !binding && !finalRead && !seen.read(back, 1).length ? 'no kept text'
        : selection ? 'a Selection is already open'
        : surface === null ? 'no Surface' : grid === null ? 'no grid yet' : null;
      if (refused !== null) {
        say(`Selection refused at ${Math.round(press.x)},${Math.round(press.y)}: ${refused}`);
        return false;
      }
      say(`Selection asked for at ${Math.round(press.x)},${Math.round(press.y)}`);
      selection = { press, askedAt: clock.now(), offset: 0, known: null };
      if (binding) schedule();
      else if (!finalRead) paintKept(false);
      return true;
    },

    endSelection,

    followSelectionPress(point: SurfacePoint, lifted: boolean): void {
      if (disposed || !selection) return;
      surface?.followSelectionPress(point, lifted);
    },

    scroll(lines: number, size: Grid): void {
      if (disposed || lines === 0 || options.cover?.scroll(lines)) return;
      if (!binding) {
        if (finalRead) {
          void finalRead.then(() => {
            if (!binding && !disposed) this.scroll(lines, size);
          });
          return;
        }
        const next = seen.scroll(back, lines, rows);
        local.onOlderUnavailable?.(lines > 0 && next < back + lines);
        if (back !== next) {
          back = next;
          paintKept();
        }
        return;
      }

      // A gesture starting after a pause may be the first since the Pane began
      // running something else entirely, and what a scroll should become
      // depends on that.
      refreshState();

      if (state?.alternate) {
        // A frozen Pane sends its program nothing: the program would move a
        // screen that the Surface no longer follows.
        if (selection) return;
        if (state.wantsMouse) {
          // Back into notches, with the remainder carried rather than lost.
          wheelCarry += lines;
          const notches = Math.trunc(wheelCarry / LINES_PER_NOTCH);
          if (notches === 0) return;
          wheelCarry -= notches * LINES_PER_NOTCH;
          // Aimed at the middle of the Surface: a mouse event whose
          // coordinates fall outside the Pane is discarded, and the middle is
          // inside whichever Pane is filling the Window.
          const text = wheelSequence(
            notches > 0 ? 'up' : 'down',
            Math.abs(notches),
            Math.max(1, Math.round(size.cols / 2)),
            Math.max(1, Math.round(size.rows / 2)),
          );
          if (text !== '') input.type(asciiBytes(text), true);
          return;
        }
        // An application that never asked for the mouse would ignore a wheel
        // event entirely, so it gets the keys it does read — one per line.
        const text = cursorKeys(lines > 0 ? 'up' : 'down', Math.abs(lines));
        if (text !== '') input.type(asciiBytes(text), true);
        return;
      }

      const next = clampBack(back + lines, state?.scrollbackLines ?? 0);
      if (next === back) return;
      if (scrollLog.on() && clock.now() - lastUserScrollLine >= USER_SCROLL_LINE_EVERY_MS) {
        lastUserScrollLine = clock.now();
        scrollLog.say(`pane ${paneId} scrollback ${next} of ${state?.scrollbackLines ?? 0} (scrolled)`);
      }
      back = next;
      schedule();
    },

    detach,
    reattach,
    dispose(): void {
      if (disposed) return;
      say('disposed');
      disposed = true;
      detach();
      seen.clear();
      if (selection) surface?.endSelection();
      surface = null;
      selection = null;
    },
  };
}

/**
 * The row the keyboard must not cover: the cursor's, except on the alternate
 * screen.
 *
 * A shell after a `clear` has its text at the top and the row being typed on
 * under it, so following the cursor keeps that text in sight. A full-screen
 * program puts its status line at the bottom, under its cursor: Claude Code
 * types on a row with three rows of footer below it, and vim's status line is
 * under the text being edited. So on the alternate screen the last row is the
 * one kept in sight, as ADR 0008 says.
 */
function rowInSight(state: PaneState): number {
  return state.alternate ? state.height - 1 : state.cursorRow;
}
