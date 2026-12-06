import type { Log } from './log';

/**
 * The switch for scroll lines in the Log.
 *
 * A scroll view makes many events a second, and ADR 0010 keeps them out of the
 * Log because they fill it. This is the one gate that lets the user turn them
 * on for the time they chase a jump. Callers ask `on()` before they build a
 * line, so a view with the Setting off pays for one boolean read.
 */
export interface ScrollLog {
  on(): boolean;
  /** Records the line under the tag `scroll`, and does nothing while off. */
  say(text: string): void;
  /** Turns the lines on or off. A change makes one line in the Log, so a reader sees the span. */
  set(on: boolean): void;
}

export const SCROLL_TAG = 'scroll';

export function createScrollLog(log: Log): ScrollLog {
  let enabled = false;
  return {
    on: () => enabled,
    say(text) {
      if (enabled) log.record(SCROLL_TAG, text);
    },
    set(on) {
      if (on === enabled) return;
      enabled = on;
      log.record(SCROLL_TAG, on ? 'scroll logging on' : 'scroll logging off');
    },
  };
}

/** A scroll log that is always off. What a module gets when nobody asked. */
export const silentScrollLog: ScrollLog = { on: () => false, say: () => {}, set: () => {} };
