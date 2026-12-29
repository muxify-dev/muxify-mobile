/**
 * A Screen Notice: what a screen tells the user about a wait or a problem,
 * outside its content (ADR 0060). Its kind sets the form, place, duration,
 * controls and what the content under it can do. One helper per source turns
 * the source's state into a candidate; `NoticeLayer` picks one with `pickNotice`.
 */

import type { HostReadError } from './host-read';
import { hostWriteDoing, SHOW_ELAPSED_AFTER_S, withElapsed, type HostWrite } from './host-write';
import { nextStageAt, waitNote } from './outage';

/** A Wait shows this long after it starts (D7), so a quick answer shows nothing. */
export const WAIT_SHOWS_AFTER_MS = 500;

/** A Note stays this long (D11). */
export const NOTE_STAYS_MS = 4000;

export const TRYING_AGAIN = 'Trying again…';

export interface NoticeAction {
  id: string;
  label: string;
  onPress: () => void;
  /** Set to false for an action that is not the one the notice asks for; it is drawn quiet. */
  prominent?: boolean;
  /** Shown and not pressable: the action exists, and cannot be done now. */
  disabled?: boolean;
  testID?: string;
}

export type OneTo3<T> = readonly [T] | readonly [T, T] | readonly [T, T, T];

/** ✕ and a swipe up call `onClose`; or one of the actions closes it, and there is no ✕. */
export type EventClose =
  | { by: 'x'; onClose: () => void; actions: readonly [] | readonly [NoticeAction] | readonly [NoticeAction, NoticeAction] }
  | { by: 'action'; actions: OneTo3<NoticeAction> };

/**
 * A Blocker has no close and needs a fix (D12). A Note has no actions (D11).
 * An Event always has a way to close. `tsc` rejects each of the other forms.
 * `NoticeLayer` times a Wait from the render that first has its key, and says
 * under it that it takes too long, unless the source knows better.
 */
export type ScreenNotice =
  | {
      kind: 'wait';
      key: string;
      title: string;
      /** The seconds count from here once the wait has run for 5 s. A write that runs longer says so. */
      elapsedFrom?: number;
      /** When the wait began, where that is before the Banner could show it, such as the loss of a link in its Grace Time. */
      since?: number;
      /** A lost link names the Host it is trying again. */
      retryingHost?: string;
      /** Work that is long when all is well, such as an install: it never says that it takes too long. */
      takesLong?: true;
      /** A Wait that the user can hurry, such as the Link Watch's "Try now". */
      actions?: readonly [NoticeAction];
    }
  | {
      kind: 'blocker';
      key: string;
      title: string;
      reason?: string;
      /** The title is text from a terminal, and is set in the terminal's kind of type. */
      code?: boolean;
      actions: OneTo3<NoticeAction>;
      /** The fix runs: a spinner, "Trying again…", and the actions are off until it ends. */
      retrying?: boolean;
    }
  | { kind: 'event'; key: string; title: string; row?: string; reason?: string; code?: boolean; done?: boolean; at: number; close: EventClose }
  | { kind: 'note'; key: string; title: string; at: number; onGone: () => void };

export type NoticeKind = ScreenNotice['kind'];

/** The order of D10: the Banner shows the first kind that a screen has. */
const ORDER: readonly NoticeKind[] = ['blocker', 'event', 'wait', 'note'];

/** What the layer knows that a notice does not: when each Wait began, and whether a Banner is on screen. */
export interface NoticeTiming {
  /** A Banner already on screen changes at once, so Try again answers in the render of the tap. */
  bannerShown: boolean;
  /** When each Wait began, by key. A Wait with no start began now. */
  starts: ReadonlyMap<string, number>;
}

const NO_TIMING: NoticeTiming = { bannerShown: false, starts: new Map() };

function stampOf(notice: ScreenNotice, timing: NoticeTiming, now: number): number {
  switch (notice.kind) {
    case 'wait':
      return timing.starts.get(notice.key) ?? now;
    case 'event':
    case 'note':
      return notice.at;
    case 'blocker':
      return 0;
  }
}

/** How long a Wait has run, for its note, or null for one that has none. */
function ranFor(notice: Extract<ScreenNotice, { kind: 'wait' }>, timing: NoticeTiming, now: number): number | null {
  if (notice.takesLong) return null;
  return now - (notice.since ?? notice.elapsedFrom ?? stampOf(notice, timing, now));
}

/**
 * Whether the notice may be drawn at `now`. A Wait waits 0.5 s from its start,
 * unless a Banner is on screen already, which then changes at once. A Note goes
 * after 4 s.
 */
function isVisible(notice: ScreenNotice, now: number, timing: NoticeTiming): boolean {
  switch (notice.kind) {
    case 'wait':
      return timing.bannerShown || now - stampOf(notice, timing, now) >= WAIT_SHOWS_AFTER_MS;
    case 'note':
      return now - notice.at < NOTE_STAYS_MS;
    case 'blocker':
    case 'event':
      return true;
  }
}

/**
 * The one Banner for the candidates of a screen (D10): Blocker, then Event,
 * Wait, Note; in one kind the newest, and the later candidate on a tie.
 */
export function pickNotice(
  candidates: readonly ScreenNotice[],
  now: number,
  timing: NoticeTiming = NO_TIMING,
): ScreenNotice | null {
  let best: ScreenNotice | null = null;
  for (const notice of candidates) {
    if (!isVisible(notice, now, timing)) continue;
    if (best === null) {
      best = notice;
      continue;
    }
    const rank = ORDER.indexOf(notice.kind) - ORDER.indexOf(best.kind);
    if (rank < 0 || (rank === 0 && stampOf(notice, timing, now) >= stampOf(best, timing, now))) best = notice;
  }
  return best;
}

/**
 * The next time that the pick or its words change, or null: a Wait at 0.5 s,
 * a Note at 4 s, a Wait that counts seconds at 5 s and then each second after,
 * and a Wait whose note changes because it takes too long.
 */
export function nextChange(
  candidates: readonly ScreenNotice[],
  now: number,
  timing: NoticeTiming = NO_TIMING,
): number | null {
  let next: number | null = null;
  const consider = (at: number) => {
    if (at > now && (next === null || at < next)) next = at;
  };
  for (const notice of candidates) {
    if (notice.kind === 'note') consider(notice.at + NOTE_STAYS_MS);
    if (notice.kind !== 'wait') continue;
    if (!timing.bannerShown) consider(stampOf(notice, timing, now) + WAIT_SHOWS_AFTER_MS);
    const ran = ranFor(notice, timing, now);
    const noteAt = ran === null ? null : nextStageAt(ran);
    if (ran !== null && noteAt !== null) consider(now + noteAt - ran);
    if (notice.elapsedFrom !== undefined) {
      const seconds = Math.floor(Math.max(0, now - notice.elapsedFrom) / 1000);
      consider(notice.elapsedFrom + (seconds < SHOW_ELAPSED_AFTER_S ? SHOW_ELAPSED_AFTER_S : seconds + 1) * 1000);
    }
  }
  return next;
}

/** The words a Banner draws for a notice at `now`: the title and the line under it. */
export function noticeWords(notice: ScreenNotice, now: number, timing: NoticeTiming = NO_TIMING): { title: string; body?: string } {
  switch (notice.kind) {
    case 'wait': {
      const title = notice.elapsedFrom === undefined ? notice.title : withElapsed(notice.title, notice.elapsedFrom, now);
      const ran = ranFor(notice, timing, now);
      const note = ran === null ? null : waitNote(ran, notice.retryingHost);
      return note === null ? { title } : { title, body: note };
    }
    case 'blocker':
      if (notice.retrying) {
        return { title: TRYING_AGAIN, body: notice.reason === undefined ? notice.title : `${notice.title}. ${notice.reason}` };
      }
      return { title: notice.title, body: notice.reason };
    case 'event':
      return { title: notice.title, body: notice.reason };
    case 'note':
      return { title: notice.title };
  }
}

/** How a Banner draws a notice of each kind: what leads the text, and its tone. */
export function styleOf(notice: ScreenNotice): { leading: 'spinner' | 'info' | 'warning'; tone: 'neutral' | 'warning' } {
  switch (notice.kind) {
    case 'wait':
      return { leading: 'spinner', tone: 'neutral' };
    case 'blocker':
      return { leading: notice.retrying ? 'spinner' : 'warning', tone: 'warning' };
    case 'event':
      return notice.done ? { leading: 'info', tone: 'neutral' } : { leading: 'warning', tone: 'warning' };
    case 'note':
      return { leading: 'info', tone: 'neutral' };
  }
}

/** The candidates of a screen, without the sources that have nothing to say. */
export function noticesOf(...candidates: readonly (ScreenNotice | null | false)[]): ScreenNotice[] {
  return candidates.filter((notice): notice is ScreenNotice => notice !== null && notice !== false);
}

/** Try again, as every notice with a fix to run offers it. */
export const tryAgainAction = (onPress: () => void, disabled = false): NoticeAction => ({
  id: 'try-again', label: 'Try again', onPress, ...(disabled ? { disabled } : {}), testID: 'try-again',
});

/**
 * How a failed read shows. A failure is a Blocker only over content that
 * needs the read: the content must then work without it, or not work at all.
 * Where the content under the layer still works, it is an Event that Try again
 * and ✕ answer, from `at` on.
 */
export type ReadFailure = { failure: 'blocker' } | { failure: 'event'; at: number; onClose: () => void };

/**
 * A Host Read: running is a Wait, a failure is a Blocker or an Event with Try
 * again, as `failure` says. `hostProblemShown`: the screen shows the Host
 * Problem itself, with its own Try again, so a read that met it says nothing.
 */
export function hostReadNotice({
  key,
  read,
  doing,
  hostProblemShown = false,
  ...onFailure
}: {
  key: string;
  read: { isPending: boolean; error: Pick<HostReadError<unknown>, 'reason' | 'hostProblem'> | null; retry: () => void };
  /** What runs, such as "Reading Go to". */
  doing: string;
  hostProblemShown?: boolean;
} & ReadFailure): ScreenNotice | null {
  const { error, isPending } = read;
  if (error !== null && !(error.hostProblem && hostProblemShown)) {
    if (onFailure.failure === 'event') {
      return {
        kind: 'event',
        key,
        title: error.reason,
        at: onFailure.at,
        close: { by: 'x', onClose: onFailure.onClose, actions: [tryAgainAction(read.retry, isPending)] },
      };
    }
    return { kind: 'blocker', key, title: error.reason, retrying: isPending, actions: [tryAgainAction(read.retry)] };
  }
  return isPending && error === null ? { kind: 'wait', key, title: `${doing}…` } : null;
}

/** A Host Write as a sheet's `useHostWrite` hands it over. */
export interface HostWriteHandle {
  write: HostWrite;
  /** The saved Host's name, once it is read. */
  hostName: string | null;
  /** Closes the failed or unsure end that the Event shows. */
  dismiss: () => void;
}

/**
 * A Host Write: running is a Wait that counts seconds after 5 s; failed with
 * no reasons for fields is an Event with Retry and ✕; failed with them says
 * nothing, because the fields show them; unsure is a Blocker with Check.
 */
export function hostWriteNotice(
  key: string,
  { write, hostName, dismiss }: HostWriteHandle,
  { sending, attaching, mayHaveHappened, onRetry, retryLabel = 'Retry', onCheck }: {
    /** What `sending` does, such as "Creating Fix login". */
    sending: string;
    attaching?: string;
    /** What may be true when the write is unsure, such as "The Topic may exist." */
    mayHaveHappened: string;
    onRetry: () => void;
    retryLabel?: string;
    onCheck: () => void;
  },
): ScreenNotice | null {
  switch (write.kind) {
    case 'idle':
      return null;
    case 'running':
      return {
        kind: 'wait',
        key,
        title: `${hostWriteDoing(write, { host: hostName, sending, attaching, mayHaveHappened })}…`,
        elapsedFrom: write.since,
      };
    case 'failed':
      if (write.fields) return null;
      return {
        kind: 'event',
        key,
        title: write.reason,
        at: write.endedAt,
        close: { by: 'x', onClose: dismiss, actions: [{ id: 'retry', label: retryLabel, onPress: onRetry, testID: 'retry' }] },
      };
    case 'unsure':
      return {
        kind: 'blocker',
        key,
        title: `${write.reason} ${mayHaveHappened}`,
        actions: [{ id: 'check', label: 'Check', onPress: onCheck, testID: 'check' }],
      };
  }
}

/**
 * The words tmux gave for a command that failed with nobody waiting on it: an
 * Event in a mono face with ✕. The Connection is fine, so nothing is blocked.
 */
export function troubleNotice(trouble: { text: string; at: number; note?: boolean } | null, onClose: () => void): ScreenNotice | null {
  if (trouble?.note) return { kind: 'note', key: `pane-trouble-note-${trouble.at}`, title: trouble.text, at: trouble.at, onGone: onClose };
  return trouble && { kind: 'event', key: 'pane-trouble', title: trouble.text, code: true, at: trouble.at, close: { by: 'x', onClose, actions: [] } };
}

/** The Host Problem: a Blocker with Try again, `retrying` while Try again runs. */
export function hostProblemNotice({
  key,
  title,
  reason,
  retrying,
  onRetry,
}: {
  key: string;
  title: string;
  reason: string | null;
  retrying: boolean;
  onRetry: () => void;
}): ScreenNotice {
  return {
    kind: 'blocker',
    key,
    title,
    ...(reason === null ? {} : { reason }),
    retrying,
    actions: [tryAgainAction(onRetry)],
  };
}
