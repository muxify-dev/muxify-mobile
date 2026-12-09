import type { PaneConversation } from '@/hooks/use-conversation';
import { terminalClearance, type ScreenRect } from '@/lib/terminal-clearance';

/**
 * Whether the user wants the system keyboard up. See CONTEXT.md, Keyboard
 * Intent. The Attach holds it, and only a user act changes it, with one
 * exception: `onOpen` is the time after a Session opens and before the feed of
 * its active Pane says what the user does there (see openIntent). It plans as
 * `down`, and the first answer of the feed settles it to `up` or `down`.
 */
export type KeyboardIntent = 'up' | 'down' | 'onOpen';

/** The Intent an Attach starts with, and the one a screen without an Attach plans with. The one place that says it. */
export const DEFAULT_INTENT: KeyboardIntent = 'onOpen';

/**
 * Whether a physical keyboard is in use, as the native KeyboardSnapshot
 * module says. `unknown` is the time before its first check: nothing may be
 * decided on it, and it is never "absent".
 */
export type PhysicalKeyboard = 'unknown' | 'inUse' | 'absent';

/**
 * What iOS says about the keyboard, as the native module mirrors it. The one
 * source of keyboard facts. See ADR 0043.
 */
export interface KeyboardSnapshot {
  readonly physical: PhysicalKeyboard;
  /**
   * A key press proved the physical keyboard since GameController last said
   * "not connected". A check or a connect notice does not: iOS gives both at
   * launch for a stale "connected" from before the app started.
   */
  readonly confirmed: boolean;
  /** The software keyboard where it shows in the window, or null when none does. */
  readonly software: ScreenRect | null;
}

/** What the app holds until the native module has answered. */
export const UNKNOWN_KEYBOARD: KeyboardSnapshot = { physical: 'unknown', confirmed: false, software: null };

/**
 * A physical keyboard that the user had, and that is no longer in use: it
 * left, or iOS shows the full software keyboard in its place. The keyboard
 * that is up is then the user's, and ADR 0039 has the Attach keep it up. A
 * keyboard that only a check reported, and that iOS then shows to be stale,
 * was never there: the iOS simulator always reports one. See ADR 0043.
 */
export function physicalKeyboardLeft(before: KeyboardSnapshot, after: KeyboardSnapshot): boolean {
  return before.physical === 'inUse' && before.confirmed && after.physical === 'absent';
}

/** Which Surface must hold the keyboard, if any. */
export type KeyboardTarget =
  /** This Pane's Surface holds it. No other Surface does. */
  | { readonly kind: 'pane'; readonly paneId: string }
  /** No Surface of the Terminal Screen holds it, and the docked Composer is not asked to. */
  | { readonly kind: 'none' }
  /** The Composer docked in the Chat View holds it: the Chat View's way into the active Pane. It takes the keyboard by the same rule as the Pane's Surface. */
  | { readonly kind: 'composer' }
  /** The Composer, a Selection, a sheet, the Edge Drawer or another screen has input: nothing here touches the keyboard. */
  | { readonly kind: 'elsewhere' };

/** What the Terminal Screen knows that decides the keyboard, beside the snapshot and the intent. */
export interface KeyboardScreen {
  /** The active Pane, or null while there is none. */
  readonly activePaneId: string | null;
  /** Whether keys reach the active Pane now: Typing is open. */
  readonly typingOpen: boolean;
  /** The Composer, a Selection, a sheet, the Edge Drawer, or another screen has input. */
  readonly inputElsewhere: boolean;
  /** The Terminal Screen's bounds in the window. */
  readonly rootBounds: ScreenRect;
  /** The home indicator's inset. */
  readonly safeBottom: number;
  /** How tall the Key Row is when it shows. */
  readonly keyRowHeight: number;
  /** The Chat View shows the active Pane, with the Composer docked under it. */
  readonly chatShown: boolean;
}

/** Every keyboard decision of the Terminal Screen. It makes none of its own. */
export interface KeyboardPlan {
  readonly target: KeyboardTarget;
  /** The Key Row is mounted. Never while the physical keyboard is unknown. */
  readonly keyRow: boolean;
  /** The Surface's iPad shortcut bar (undo, redo, Paste, the language switch) is on. */
  readonly shortcutBar: boolean;
  /** A software keyboard shows in the window: the Keyboard button points down. */
  readonly keyboardShown: boolean;
  /** What the Terminal Screen keeps clear under its content. See terminalClearance. */
  readonly clearance: { readonly resting: number; readonly bottom: number };
  /** How much of the screen's bottom the Key Row takes. */
  readonly reservedBottom: number;
  /** The Window's full height, which survives a keyboard and a Composer. See ADR 0008. */
  readonly windowHeight: number;
}

/**
 * The one rule for the keyboard of the Terminal Screen. A pure function of
 * what iOS says (the snapshot), what the user wants (the intent) and what the
 * screen has open.
 *
 * Only the active Pane's Surface holds the keyboard, and only while the user
 * wants it up and keys reach that Pane. A physical keyboard in use always
 * wants the active Pane: its Surface takes first responder without raising
 * anything. In the Chat View the Pane takes input through the docked
 * Composer, so the same rule gives the keyboard to the Composer instead of
 * the Pane's Surface: a physical keyboard, or a software keyboard the user
 * wants up. `unknown` is not "in use". A Pane's first paint is not a fact
 * here, because before it tmux already takes keys (see Typing), and the new
 * Pane of a split must take the keyboard from the old one at once.
 *
 * The Key Row shows only when no physical keyboard is in use, and never
 * before the first check says so. The shortcut bar is on only for a physical
 * keyboard in use: iOS shows it as the short strip in place of the software
 * keyboard, and it has the iPad's language switch, which the user would lose
 * with it off. Over a full software keyboard it stays off, so the Key Row has
 * the 55 pt that ADR 0003 gave it. The bar's short frame is also evidence
 * that clears a false "stale" in the native rule, and a key press, a notice
 * or a changed check clears it too, so the bar does not lock itself off. See
 * ADR 0043.
 */
export function keyboardPlan(snapshot: KeyboardSnapshot, intent: KeyboardIntent, screen: KeyboardScreen): KeyboardPlan {
  const keyRow = snapshot.physical === 'absent';
  const reservedBottom = keyRow ? screen.keyRowHeight : 0;
  const clearance = terminalClearance(screen.rootBounds, snapshot.software, screen.safeBottom);
  return {
    target: targetFor(snapshot, intent, screen),
    keyRow,
    shortcutBar: snapshot.physical === 'inUse',
    keyboardShown: snapshot.software !== null,
    clearance,
    reservedBottom,
    windowHeight: Math.max(0, screen.rootBounds.height - reservedBottom - clearance.resting),
  };
}

function targetFor(snapshot: KeyboardSnapshot, intent: KeyboardIntent, screen: KeyboardScreen): KeyboardTarget {
  if (screen.inputElsewhere) return { kind: 'elsewhere' };
  const wanted = snapshot.physical === 'inUse' || intent === 'up';
  if (screen.chatShown) return wanted ? { kind: 'composer' } : { kind: 'none' };
  if (!screen.typingOpen || screen.activePaneId === null) return { kind: 'none' };
  return wanted ? { kind: 'pane', paneId: screen.activePaneId } : { kind: 'none' };
}

/**
 * The Intent that an open settles on, or null while the feed has not answered
 * and is not late. A new Agent has no conversation: the user will write, so up.
 * An Agent with a conversation is for reading, and a Pane with no Agent, a Host
 * with no Host Server or a feed that failed has nothing to write to the Agent:
 * down. A feed that is late is not waited for.
 */
export function openIntent(feed: PaneConversation, late: boolean): 'up' | 'down' | null {
  switch (feed.kind) {
    case 'waiting':
      return late ? 'down' : null;
    case 'no-feed':
    case 'failed':
      return 'down';
    case 'following': {
      const { agent, id, count } = feed.conversation;
      return agent !== null && (id === null || count === 0) ? 'up' : 'down';
    }
  }
}

/**
 * The Surface that must stay mounted, out of sight, so that the system
 * keyboard does not go down: the one that last took the keyboard (`holder`),
 * while the target's Surface (`taker`) is on screen and has not said that it
 * took it, and the holder is no longer on screen. Null when there is none.
 * UIKit takes the keyboard down when its first responder leaves the window,
 * also when a new first responder comes in the same pass, so the holder
 * leaves only after the taker has taken first responder from it (ADR 0057).
 */
export function keyboardHandOver<Slot extends { readonly pane: { readonly id: string } }>(
  holder: Slot | null,
  taker: Slot | undefined,
  onScreen: readonly Slot[],
): Slot | null {
  if (holder === null || taker === undefined || holder.pane.id === taker.pane.id) return null;
  return onScreen.some((slot) => slot.pane.id === holder.pane.id) ? null : holder;
}

/**
 * What one Pane's Surface does with the system keyboard, for the plan's
 * target. The Surface applies it natively, and again each time it enters the
 * window: so the new Surface of a split takes first responder in the native
 * pass that mounts it, while keyboardHandOver keeps the old one in the
 * window (ADR 0057).
 *
 * The target's Surface takes it. Another Pane's Surface keeps what it has: the
 * target's Surface takes first responder from it, and a give that came first
 * would take the keyboard down. With no target, or the docked Composer as
 * the target, every Surface gives it up. When input is elsewhere, no Surface
 * touches it.
 */
export function surfaceKeyboard(target: KeyboardTarget, paneId: string): 'take' | 'give' | 'keep' {
  switch (target.kind) {
    case 'pane':
      return target.paneId === paneId ? 'take' : 'keep';
    case 'none':
    case 'composer':
      return 'give';
    case 'elsewhere':
      return 'keep';
  }
}

/**
 * What the user wants after the native Composer says that the user, not the
 * app, put the keyboard up (`focused`) or took it down: a tap on the field, the
 * hide key, a drag down. Null when something else has input (a sheet, the Edge
 * Drawer, a Selection, another screen): the system moves the keyboard then, and
 * that is not a wish. The app's own focus and blur never come here.
 */
export function intentFromComposer(focused: boolean, inputElsewhere: boolean): KeyboardIntent | null {
  if (inputElsewhere) return null;
  return focused ? 'up' : 'down';
}

export function sameKeyboardTarget(a: KeyboardTarget, b: KeyboardTarget): boolean {
  return a.kind === b.kind && (a.kind !== 'pane' || (b.kind === 'pane' && a.paneId === b.paneId));
}
