import type { Clock, Timer } from '@/lib/clock';

import type { ScrollLog } from './scroll-log';

/**
 * The smallest step between two scroll events, with no finger on the list,
 * that counts as a jump.
 *
 * Scroll events come 32 ms apart. A finger, or the end of a fling, moves less
 * than this between two of them, and the motion states below cover both. A
 * bigger step while the list is still was made by layout or by code, which is
 * what the Log has to explain.
 */
export const JUMP_THRESHOLD = 40;

/**
 * The smallest step between two scroll events, with a finger on the list, that
 * counts as a jump, when the visible list is shorter than this.
 *
 * A finger moves the list only by its own travel, and between two events,
 * 32 ms apart, it travels far less than the visible list. A bigger step under
 * the finger was made by layout or by code: on a phone, one list moved 1800
 * points while the finger moved 50.
 */
export const DRAG_JUMP_MIN = 400;

/** A programmatic request this near before a jump is named as its cause. */
export const CAUSE_WINDOW_MS = 1000;
/** Scroll events while a finger or a fling moves the list make at most one line in this time. */
export const SAMPLE_EVERY_MS = 1000;
/** A change of the content height makes at most one line in this time. */
export const CONTENT_EVERY_MS = 500;
/** A re-measure of a row above the view must differ by more than this to be a line. */
const REMEASURE_THRESHOLD = 1;
/** The most row keys one line names. */
const KEYS_NAMED = 3;
/** How far the step may differ from the change that explains it: keep-still, a held anchor, or the bottom. */
const KEEP_STILL_TOLERANCE = 2;

/**
 * The list the watch follows (ADR 0072). The React Native engine is an inverted `FlatList`: its offset
 * counts from the newest row, and `maintainVisibleContentPosition` keeps the place (keep-still). The
 * native engine's offset counts from the top, and its layout keeps the place: it says so with
 * `anchorHeld`, and at the bottom it moves the offset with the content and the viewport.
 */
export type ScrollEngine = 'react-native' | 'native';

/** What moves the list: nothing, a finger, or a fling after the finger left. */
export type Motion = 'still' | 'drag' | 'momentum';

/** The last time code, not the user, asked the list to scroll. */
interface Request {
  who: string;
  at: number;
}

/** What one scroll event reports. */
export interface ScrollPosition {
  offset: number;
  content: number;
  viewport: number;
}

/**
 * A model of one scroll view, for the Log.
 *
 * It follows what the native list reports, and says, under the tag `scroll`,
 * what explains a jump: the step itself, the cause when code asked for it, the
 * rows that came or went around the view, a row above the view that measured
 * again, and whether keep-still held the place. It decides nothing and moves
 * nothing. The scalar state is kept while the sink is off, so turning it on in
 * the middle of a view gives right numbers and rows at once. Only the lines
 * wait for the sink: the Setting off costs a few assignments per event.
 */
export interface ScrollWatch {
  mounted(place: number): void;
  unmounted(offset: number): void;
  scrolled(position: ScrollPosition): void;
  dragBegin(offset: number): void;
  dragEnd(offset: number, velocity: number): void;
  momentumBegin(offset: number): void;
  momentumEnd(offset: number): void;
  content(height: number): void;
  viewport(height: number): void;
  /** The row keys, newest first, as the list holds them. */
  rows(keys: readonly string[]): void;
  rowHeight(key: string, height: number): void;
  /** The keys of the rows in view. */
  visible(keys: readonly string[]): void;
  /** Whether the list is at its bottom, and how many rows keep-still holds while it is not. */
  bottom(atBottom: boolean, kept: number): void;
  /** Code asked the list to scroll to `offset`: its bottom when left out. */
  programmatic(who: string, offset?: number): void;
  /** The height of the software keyboard, or null when there is none. */
  keyboard(height: number | null): void;
  /** The native layout moved the offset by `by` points to keep the Anchor Row `anchor` still. */
  anchorHeld(anchor: string, by: number): void;
}

export function createScrollWatch(label: string, sink: ScrollLog, clock: Clock, engine: ScrollEngine = 'react-native'): ScrollWatch {
  const say = (text: string) => sink.say(`${label} ${text}`);

  let offset = 0;
  // The sizes as the size events gave them. A scroll event carries its own, which the jump line reports.
  let contentSize = 0;
  let viewportSize = 0;
  let motion: Motion = 'still';
  let request: Request | null = null;
  let contentAtLastScroll: number | null = null;
  let viewportAtLastScroll: number | null = null;
  /** The last move of the native layout that held the Anchor Row, until a scroll event shows it. */
  let held: { anchor: string; by: number; at: number } | null = null;

  let lastSampleAt = -Infinity;
  let reportedContent: number | null = null;
  let lastContentLineAt = -Infinity;
  let contentTimer: Timer | null = null;

  let keys: readonly string[] = [];
  let place = new Map<string, number>();
  let inView = new Set<string>();
  const heights = new Map<string, number>();
  let atBottom: boolean | null = null;
  let keyboardHeight: number | null = null;

  /** The newest and the oldest index in the view, or null when none is known. */
  function viewRange(order: ReadonlyMap<string, number>): [number, number] | null {
    let newest = Infinity;
    let oldest = -Infinity;
    for (const key of inView) {
      const index = order.get(key);
      if (index === undefined) continue;
      newest = Math.min(newest, index);
      oldest = Math.max(oldest, index);
    }
    return newest > oldest ? null : [newest, oldest];
  }

  /** "newer 1, inside 0, older 2": where rows sit against the view. The list is newest first. */
  function against(group: readonly string[], order: ReadonlyMap<string, number>): string {
    const range = viewRange(order);
    let newer = 0;
    let inside = 0;
    let older = 0;
    for (const key of group) {
      const index = order.get(key) as number;
      if (range === null || (index >= range[0] && index <= range[1])) inside += 1;
      else if (index < range[0]) newer += 1;
      else older += 1;
    }
    return `${group.length} (newer ${newer}, inside ${inside}, older ${older}): ${group.slice(0, KEYS_NAMED).join(', ')}`;
  }

  function sayContent(height: number) {
    const was = reportedContent;
    reportedContent = height;
    lastContentLineAt = clock.now();
    say(was === null ? `content ${height}` : `content ${height} (${signed(height - was)})`);
  }

  return {
    mounted(at) {
      offset = at;
      if (sink.on()) say(`mounted at ${Math.round(at)}`);
    },

    unmounted(at) {
      clock.cancel(contentTimer);
      contentTimer = null;
      if (sink.on()) say(`unmounted at ${Math.round(at)}`);
    },

    scrolled(position) {
      const before = offset;
      const step = position.offset - before;
      const contentBefore = contentAtLastScroll ?? position.content;
      const viewportBefore = viewportAtLastScroll ?? position.viewport;
      offset = position.offset;
      contentAtLastScroll = position.content;
      viewportAtLastScroll = position.viewport;
      const hold = held;
      held = null;
      if (!sink.on()) return;

      const jump = motion === 'still'
        ? Math.abs(step) > JUMP_THRESHOLD
        : motion === 'drag' && Math.abs(step) > Math.max(position.viewport, DRAG_JUMP_MIN);
      if (jump) {
        const contentChange = position.content - contentBefore;
        const viewportChange = position.viewport - viewportBefore;
        const cause = request !== null && clock.now() - request.at <= CAUSE_WINDOW_MS
          ? `programmatic ${request.who} ${clock.now() - request.at} ms ago`
          : engine === 'native' ? nativeCause(step, hold, contentChange, viewportChange)
            // Off the bottom, keep-still moves the offset by what the content grew: the user sees nothing move.
            : atBottom === false && Math.abs(step - contentChange) <= KEEP_STILL_TOLERANCE
              ? `keep-still (content ${signed(Math.round(contentChange))})`
              : 'no cause seen';
        // Keep-still on, but not what explains the step, is the clue for a step under the finger.
        const keepStill = engine === 'react-native' && atBottom === false && !cause.startsWith('keep-still') ? ' · keep-still on' : '';
        say(
          `jump ${Math.round(before)} → ${Math.round(offset)} (${signed(Math.round(step))}) · ` +
          `content ${Math.round(position.content)} (${signed(Math.round(contentChange))}) · ` +
          `viewport ${Math.round(position.viewport)} · ${motion === 'still' ? 'no drag' : 'under the finger'}${keepStill} · ` +
          `cause: ${cause}`,
        );
        return;
      }
      if (motion === 'still') return;
      if (clock.now() - lastSampleAt >= SAMPLE_EVERY_MS) {
        lastSampleAt = clock.now();
        say(`${motion} at ${Math.round(offset)}`);
      }
    },

    dragBegin(at) {
      offset = at;
      motion = 'drag';
      if (sink.on()) say(`drag begin at ${Math.round(at)}`);
    },

    dragEnd(at, velocity) {
      offset = at;
      // A fling is told by momentumBegin, which comes right after this when the list decelerates.
      motion = 'still';
      if (sink.on()) say(`drag end at ${Math.round(at)}, velocity ${velocity.toFixed(2)}`);
    },

    momentumBegin(at) {
      offset = at;
      motion = 'momentum';
    },

    momentumEnd(at) {
      offset = at;
      // The list also ends a momentum after code asked it to scroll.
      const word = motion === 'momentum' ? 'momentum' : 'scroll';
      motion = 'still';
      if (sink.on()) say(`${word} end at ${Math.round(at)}`);
    },

    content(height) {
      if (height === contentSize) return;
      contentSize = height;
      if (!sink.on() || contentTimer !== null) return;
      const wait = CONTENT_EVERY_MS - (clock.now() - lastContentLineAt);
      if (wait <= 0) {
        sayContent(height);
        return;
      }
      // The lines that fall inside the wait become one, with the net change.
      contentTimer = clock.after(wait, () => {
        contentTimer = null;
        if (sink.on() && contentSize !== reportedContent) sayContent(contentSize);
      });
    },

    viewport(height) {
      const was = viewportSize;
      viewportSize = height;
      if (height !== was && sink.on()) say(`viewport ${Math.round(height)} (was ${Math.round(was)})`);
    },

    rows(next) {
      const before = keys;
      const orderBefore = place;
      keys = next;
      place = new Map(next.map((key, index) => [key, index]));
      for (const key of heights.keys()) if (!place.has(key)) heights.delete(key);
      if (!sink.on()) return;
      if (before.length === 0 && next.length === 0) return;

      const added = next.filter((key) => !orderBefore.has(key));
      const removed = before.filter((key) => !place.has(key));
      if (added.length === 0 && removed.length === 0) return;

      const keepStill = atBottom === null ? '' : engine === 'native'
        ? atBottom ? ' · at the bottom: the newest row stays at the bottom' : ' · anchorHeld: the Anchor Row stays still'
        : atBottom
          ? ' · keep-still idle: at the bottom'
          : ' · keep-still acts: maintainVisibleContentPosition holds row 0';
      if (before.length > 0 && next.length > 0 && removed.length === before.length) {
        say(`rows re-keyed: none of ${before.length} keys kept, now ${next.length}${keepStill}`);
        return;
      }
      const parts = [`rows ${before.length} → ${next.length}`];
      if (added.length > 0) parts.push(`added ${against(added, place)}`);
      if (removed.length > 0) parts.push(`removed ${against(removed, orderBefore)}`);
      say(parts.join(' · ') + keepStill);
    },

    rowHeight(key, height) {
      const was = heights.get(key);
      heights.set(key, height);
      if (!sink.on() || was === undefined || Math.abs(height - was) <= REMEASURE_THRESHOLD) return;
      const range = viewRange(place);
      const index = place.get(key);
      // The newest row grows with every chunk of a streaming answer: only a row older than the view moves what is in it.
      if (range === null || index === undefined || index <= range[1]) return;
      say(`row ${key} above the view measured again ${Math.round(was)} → ${Math.round(height)}`);
    },

    visible(next) {
      inView = new Set(next);
    },

    bottom(now, count) {
      const was = atBottom ?? true;
      atBottom = now;
      if (!sink.on() || was === now) return;
      if (engine === 'native') say(now ? 'at the bottom' : `left the bottom at ${Math.round(offset)}`);
      else say(now ? 'keep-still off: at the bottom' : `keep-still on: left the bottom at ${Math.round(offset)}, holds ${count} rows`);
    },

    programmatic(who, offset = 0) {
      request = { who, at: clock.now() };
      if (sink.on()) say(`scrollToOffset ${Math.round(offset)} asked by ${who}`);
    },

    keyboard(height) {
      if (height === keyboardHeight) return;
      keyboardHeight = height;
      if (sink.on()) say(height === null ? 'keyboard hidden' : `keyboard shown ${Math.round(height)}`);
    },

    anchorHeld(anchor, by) {
      held = { anchor, by, at: clock.now() };
      if (sink.on()) say(`anchorHeld ${anchor} ${signed(Math.round(by))}`);
    },
  };

  /**
   * What explains a step of the native list with no finger on it: the layout held the Anchor Row by
   * that much (rule 2), or the list stayed at the bottom while the content or the viewport changed (rule 1).
   */
  function nativeCause(step: number, hold: { anchor: string; by: number; at: number } | null, content: number, viewport: number): string {
    if (hold !== null && clock.now() - hold.at <= CAUSE_WINDOW_MS && Math.abs(step - hold.by) <= KEEP_STILL_TOLERANCE) {
      return `anchorHeld ${hold.anchor} (${signed(Math.round(hold.by))})`;
    }
    if (atBottom !== false && Math.abs(step - (content - viewport)) <= KEEP_STILL_TOLERANCE) {
      return `at the bottom (content ${signed(Math.round(content))}, viewport ${signed(Math.round(viewport))})`;
    }
    return 'no cause seen';
  }
}

/** A change as a number with its sign, so a reader sees which way it went. */
function signed(change: number): string {
  return change < 0 ? `${change}` : `+${change}`;
}
