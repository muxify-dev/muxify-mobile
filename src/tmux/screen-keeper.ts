import type { Clock } from '@/lib/clock';
import type { Key } from '@/outbox/key-lane';

import { createCursorRow } from './cursor-row';
import { bytesOfKey, nameOfKey, splitKeys } from './key-bindings';
import { sameGrid, type Grid } from './tmux-client';
import { isPopup, opensMode, type ScreenSize, type TmuxScreen, type TmuxScreenEvents } from './tmux-screen';

/** How long an overlay waits for text before it shows, for a popup of a program that prints nothing. */
const TEXT_LIMIT_MS = 1_000;
/** After this the Client read the key, and a menu that it closed is gone. */
const MENU_CHECK_MS = 50;
/** How long a Client stays after its mode ended. It gives the keys that are still on their way to the program. */
const LAST_KEYS_MS = 1_000;

/** What a Temporary Client shows, for the screen to draw over the Panes. */
export interface ScreenOverlay extends ScreenSize {
  readonly id: number;
  /** False until tmux drew its text, so that the Panes stay in sight and nothing blinks. */
  readonly shown: boolean;
  /** The row of the cursor, which the keyboard and the hidden status line must not cover. */
  readonly rowInSight: number;
}

/** Writes to the Surface of an overlay. It answers when the terminal has the bytes. */
export type OverlaySurface = { write(bytes: Uint8Array): Promise<void> };

interface Current {
  readonly id: number;
  readonly command: string;
  overlay: ScreenOverlay | null;
  screen: TmuxScreen | null;
  /** What it shows is a mode of the Pane, or can become one. */
  readonly mode: boolean;
  /** tmux said that the mode is there, so the screen is over when it ends. */
  follows: boolean;
  /** Its mode ended. A key on its way still learns by itself that no one took it. */
  over: boolean;
  readonly keys: Key[];
  typing: boolean;
  surface: OverlaySurface | null;
  /** What tmux drew before the Surface was ready. */
  unwritten: Uint8Array[];
}

/**
 * Holds the one Temporary Client of an Attach: it opens one for a binding that draws a tmux screen, or for a mode
 * that something else started, types the keys into it, and ends it when its screen is gone.
 */
export function createScreenKeeper({ clock, say, open, inMode, scrollMode, show, giveBack, refuse, chose, copied }: {
  clock: Clock;
  say: (text: string) => void;
  open: (command: string, events: TmuxScreenEvents) => Promise<TmuxScreen>;
  /** Whether a mode covers the active Pane, or null when the Connection is gone. */
  inMode: () => Promise<boolean | null>;
  scrollMode: (lines: number) => Promise<void>;
  show: (overlay: ScreenOverlay | null) => void;
  /** Keys that no screen took. */
  giveBack: (keys: readonly Key[]) => void;
  /** Tells the user something that did not work. */
  refuse: (text: string) => void;
  /** The Session that the Client was in when its mode ended. */
  chose: (session: string) => void;
  /** Text that tmux put on the clipboard. It can come after the mode ended. */
  copied: (text: string) => void;
}) {
  let current: Current | null = null;
  let opened = 0;
  let asking = false;
  let askAgain = false;
  /** The lines of a drag that tmux has not been told. */
  let drag = 0;
  let dragging = false;

  function update(me: Current, over: Partial<ScreenOverlay>): void {
    if (current !== me || !me.overlay) return;
    me.overlay = { ...me.overlay, ...over };
    show(me.overlay);
  }

  function start(command: string): void {
    const me: Current = {
      id: opened += 1, command, overlay: null, screen: null, mode: opensMode(command), follows: command === '', over: false, keys: [], typing: false, surface: null, unwritten: [],
    };
    if (current) void end(current);
    current = me;
    say(`opening a Temporary Client for ${command === '' ? 'the mode of the Pane' : command}`);
    let cursor: ReturnType<typeof createCursorRow> | null = null;
    open(command, {
      onSize: (size) => {
        if (current !== me) return;
        cursor = createCursorRow(size.rows + size.statusRows);
        me.overlay = { ...size, id: me.id, shown: false, rowInSight: size.statusOnTop ? size.statusRows : 0 };
        show(me.overlay);
      },
      onOutput: (bytes) => {
        if (current !== me) return;
        const row = cursor?.read(bytes) ?? 0;
        if (row !== me.overlay?.rowInSight) update(me, { rowInSight: row });
        me.unwritten.push(bytes);
        flush(me);
      },
      onCopied: copied,
      onClosed: () => {
        if (current !== me) return;
        me.over = true;
        if (!me.typing) finish(me);
      },
    }).then((screen) => {
      if (current !== me) return void screen.close().catch(() => {});
      me.screen = screen;
      void type(me);
      void follow();
    }, (error: unknown) => {
      if (current !== me) return;
      say(`the Temporary Client did not open: ${String(error)}`);
      void end(me);
      refuse('tmux could not show this screen on the phone.');
    });
  }

  function flush(me: Current): void {
    const { surface } = me;
    if (!surface || me.unwritten.length === 0) return;
    const parts = me.unwritten;
    me.unwritten = [];
    for (const [index, part] of parts.entries()) {
      const written = surface.write(part);
      if (index < parts.length - 1 || me.overlay?.shown || me.over) continue;
      void written.then(() => update(me, { shown: true }), () => {});
    }
  }

  async function end(me: Current): Promise<void> {
    if (current === me) {
      current = null;
      show(null);
    }
    await me.screen?.close().catch(() => {});
  }

  /** The screen is gone: the Pane is in sight again and gets the keys that no screen took. */
  function finish(me: Current): void {
    if (current !== me) return;
    current = null;
    show(null);
    giveBack(me.keys);
    void follow();
    if (!me.follows) return void me.screen?.close().catch(() => {});
    me.screen?.session().then((session) => { if (session !== null) chose(session); }, () => {});
    clock.after(LAST_KEYS_MS, () => void me.screen?.close().catch(() => {}));
  }

  /** Types the keys one at a time: only the answer to one says whether the screen is there for the next. */
  async function type(me: Current): Promise<void> {
    if (me.typing || !me.screen) return;
    me.typing = true;
    const { screen } = me;
    try {
      while (me.keys.length > 0) {
        const key = me.keys[0];
        const name = nameOfKey(key);
        const bytes = bytesOfKey(key);
        // From `press`, tmux 3.8 runs a binding as the control Client, and one that asks something, such as the
        // search of copy mode, then waits forever. An Escape in a terminal waits for a key that can follow it.
        if (bytes && (isPopup(me.command) || (me.mode || me.follows) && name !== 'Escape')) await screen.write(bytes);
        else if (name !== null && !(await screen.press(name))) break;
        me.keys.shift();
      }
    } catch {
      // The Connection is over. A key for a screen means nothing after it.
      me.keys.length = 0;
    }
    me.typing = false;
    if (me.over || me.keys.length > 0) return finish(me);
    clock.after(MENU_CHECK_MS, () => {
      if (current !== me || me.typing) return;
      screen.stillOpen().then((open) => {
        if (!open && !me.typing) finish(me);
      }, () => {});
    });
  }

  /** Reads whether a mode covers the active Pane, after tmux said that something changed. */
  async function follow(): Promise<void> {
    askAgain = true;
    if (asking) return;
    asking = true;
    let covered: boolean | null = null;
    while (askAgain) {
      askAgain = false;
      covered = await inMode().catch(() => null);
    }
    asking = false;
    if (covered === null) return;
    const me = current;
    if (covered && !me) return start('');
    if (!me || !covered && !me.follows) return;
    me.follows = true;
    me.over = !covered;
    if (covered) return;
    update(me, { shown: false });
    if (!me.typing) finish(me);
  }

  /** One command for all that the finger moved while the last one was on its way. */
  async function scrolled(): Promise<void> {
    dragging = true;
    while (drag !== 0) {
      const lines = drag;
      drag = 0;
      await scrollMode(lines).catch(() => {});
    }
    dragging = false;
  }

  return {
    /** Opens the screen of a binding, for the keys from now on. */
    start,
    follow,
    /** Takes a key while a screen is open. False when the key is for the Pane. */
    type(key: Key): boolean {
      const me = current;
      if (!me) return false;
      if (key.kind === 'paste') {
        refuse('Close the tmux screen, such as copy mode, before you paste.');
        return true;
      }
      me.keys.push(...splitKeys(key));
      void type(me);
      return true;
    },
    isOpen: () => current !== null,
    /** Takes a drag over the Panes while a screen covers them. Only a mode has something to scroll. */
    scroll(lines: number): boolean {
      if (!current) return false;
      if (!current.follows) return true;
      drag += lines;
      if (!dragging) void scrolled();
      return true;
    },
    /** The Window has a new size. */
    resized(window: Grid): void {
      const me = current;
      if (!me?.screen || !me.overlay || sameGrid(me.overlay, window)) return;
      update(me, window);
      me.screen.resize(window);
    },
    surface(id: number, surface: OverlaySurface | null): void {
      const me = current;
      if (!me || me.id !== id) return;
      me.surface = surface;
      flush(me);
      if (surface) clock.after(TEXT_LIMIT_MS, () => {
        if (!me.overlay?.shown && !me.over) update(me, { shown: true });
      });
    },
    /** The Connection is gone, and the Client and its keys with it. The mode of the Pane stays in tmux. */
    lost(): void {
      const me = current;
      if (!me) return;
      me.keys.length = 0;
      void end(me);
    },
  };
}
