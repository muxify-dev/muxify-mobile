/**
 * A Screen Notice: what a screen tells the user about a wait or a problem,
 * outside its content (ADR 0060). Its kind sets the form, place, duration,
 * controls and what the content under it can do. One helper per source turns
 * the source's state into a candidate; `NoticeLayer` picks one with `pickNotice`.
 */

import { actionLabel, type CoverAction, type Cover } from './cover';
import type { HostReadError } from './host-read';
import type { HostScreenNotice } from './host-screen';
import { hostWriteDoing, SHOW_ELAPSED_AFTER_S, type HostWrite, type HostWriteWords } from './host-write';

export { SHOW_ELAPSED_AFTER_S };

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

type OneTo3<T> = readonly [T] | readonly [T, T] | readonly [T, T, T];

/** ✕ and a swipe up call `onClose`; or one of the actions closes it, and there is no ✕. */
export type EventClose =
  | { by: 'x'; onClose: () => void; actions: readonly [] | readonly [NoticeAction] | readonly [NoticeAction, NoticeAction] }
  | { by: 'action'; actions: OneTo3<NoticeAction> };

/**
 * A Blocker has no close and needs a fix (D12). A Note has no actions (D11).
 * An Event always has a way to close. `tsc` rejects each of the other forms.
 */
export type ScreenNotice =
  | { kind: 'wait'; key: string; title: string; since: number; showsSeconds?: boolean }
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
  | { kind: 'event'; key: string; title: string; reason?: string; code?: boolean; at: number; close: EventClose }
  | { kind: 'note'; key: string; title: string; at: number; onGone: () => void };

export type NoticeKind = ScreenNotice['kind'];

/** The order of D10: the Banner shows the first kind that a screen has. */
const ORDER: readonly NoticeKind[] = ['blocker', 'event', 'wait', 'note'];

function stampOf(notice: ScreenNotice): number {
  switch (notice.kind) {
    case 'wait':
      return notice.since;
    case 'event':
    case 'note':
      return notice.at;
    case 'blocker':
      return 0;
  }
}

/**
 * Whether the notice may be drawn at `now`. A Wait waits 0.5 s from its start,
 * unless a Banner is on screen already, which then changes at once. A Note goes
 * after 4 s.
 */
function isVisible(notice: ScreenNotice, now: number, bannerShown: boolean): boolean {
  switch (notice.kind) {
    case 'wait':
      return bannerShown || now - notice.since >= WAIT_SHOWS_AFTER_MS;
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
  bannerShown = false,
): ScreenNotice | null {
  let best: ScreenNotice | null = null;
  for (const notice of candidates) {
    if (!isVisible(notice, now, bannerShown)) continue;
    if (best === null) {
      best = notice;
      continue;
    }
    const rank = ORDER.indexOf(notice.kind) - ORDER.indexOf(best.kind);
    if (rank < 0 || (rank === 0 && stampOf(notice) >= stampOf(best))) best = notice;
  }
  return best;
}

/**
 * The next time that the pick or its words change, or null: a Wait at 0.5 s,
 * a Note at 4 s, a Wait that shows seconds at 5 s and then each second after.
 */
export function nextChange(
  candidates: readonly ScreenNotice[],
  now: number,
  bannerShown = false,
): number | null {
  let next: number | null = null;
  const consider = (at: number) => {
    if (at > now && (next === null || at < next)) next = at;
  };
  for (const notice of candidates) {
    if (notice.kind === 'note') consider(notice.at + NOTE_STAYS_MS);
    if (notice.kind !== 'wait') continue;
    if (!bannerShown) consider(notice.since + WAIT_SHOWS_AFTER_MS);
    if (notice.showsSeconds) {
      const elapsed = Math.max(0, now - notice.since);
      const seconds = Math.floor(elapsed / 1000);
      consider(notice.since + (seconds < SHOW_ELAPSED_AFTER_S ? SHOW_ELAPSED_AFTER_S : seconds + 1) * 1000);
    }
  }
  return next;
}

/** The words a Banner draws for a notice at `now`: the title and the line under it. */
export function noticeWords(notice: ScreenNotice, now: number): { title: string; body?: string } {
  switch (notice.kind) {
    case 'wait': {
      const seconds = Math.floor((now - notice.since) / 1000);
      return { title: notice.showsSeconds && seconds >= SHOW_ELAPSED_AFTER_S ? `${notice.title} ${seconds} s` : notice.title };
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

/** The candidates of a screen, without the sources that have nothing to say. */
export function noticesOf(...candidates: readonly (ScreenNotice | null | false)[]): ScreenNotice[] {
  return candidates.filter((notice): notice is ScreenNotice => notice !== null && notice !== false);
}

/**
 * A Host Read: running is a Wait, a failure is a Blocker with Try again.
 * `hostProblemShown`: the screen shows the Host Problem itself, with its own
 * Try again, so a read that met it says nothing.
 */
export function hostReadNotice({
  key,
  read,
  doing,
  hostProblemShown = false,
}: {
  key: string;
  read: { pendingSince: number | null; error: Pick<HostReadError<unknown>, 'reason' | 'hostProblem'> | null; retry: () => void };
  /** What runs, such as "Reading Go to". */
  doing: string;
  hostProblemShown?: boolean;
}): ScreenNotice | null {
  const { error, pendingSince } = read;
  if (error !== null && !(error.hostProblem && hostProblemShown)) {
    return {
      kind: 'blocker',
      key,
      title: error.reason,
      retrying: pendingSince !== null,
      actions: [{ id: 'try-again', label: 'Try again', onPress: read.retry, testID: 'try-again' }],
    };
  }
  if (pendingSince !== null && error === null) return { kind: 'wait', key, title: `${doing}…`, since: pendingSince };
  return null;
}

/**
 * A Host Write: running is a Wait that counts seconds after 5 s; failed with
 * no reasons for fields is an Event with Retry and ✕; failed with them says
 * nothing, because the fields show them; unsure is a Blocker with Check.
 */
export function hostWriteNotice({
  key,
  write,
  words,
  onRetry,
  retryLabel = 'Retry',
  onCheck,
  onClose,
  at = 0,
}: {
  key: string;
  write: HostWrite;
  words: HostWriteWords;
  onRetry: () => void;
  retryLabel?: string;
  onCheck: () => void;
  onClose: () => void;
  /** When it failed, for the newest of two Events. */
  at?: number;
}): ScreenNotice | null {
  switch (write.kind) {
    case 'idle':
      return null;
    case 'running':
      return { kind: 'wait', key, title: `${hostWriteDoing(write, words)}…`, since: write.since, showsSeconds: true };
    case 'failed':
      if (write.fields) return null;
      return {
        kind: 'event',
        key,
        title: write.reason,
        at,
        close: { by: 'x', onClose, actions: [{ id: 'retry', label: retryLabel, onPress: onRetry, testID: 'retry' }] },
      };
    case 'unsure':
      return {
        kind: 'blocker',
        key,
        title: `${write.reason} ${words.mayHaveHappened}`,
        actions: [{ id: 'check', label: 'Check', onPress: onCheck, testID: 'check' }],
      };
  }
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
    actions: [{ id: 'try-again', label: 'Try again', onPress: onRetry, testID: 'try-again' }],
  };
}

/**
 * The Cover over painted content: a wait is a Wait, a failure is a Blocker
 * with the actions of its Stop. A Session switch, or the Connection Screen,
 * gives nothing: the Title Sheet or the screen itself says it.
 */
export function coverNotice({
  key,
  cover,
  since,
  onAction,
}: {
  key: string;
  cover: Cover;
  /** When the wait began, so a label that changes (Connecting, then Restoring) keeps one start. */
  since: number;
  onAction: (action: CoverAction) => void;
}): ScreenNotice | null {
  if (cover.kind !== 'content') return null;
  const { wait, failure } = cover;
  if (failure !== null) {
    return {
      kind: 'blocker',
      key,
      title: failure.title,
      ...(failure.reason === null ? {} : { reason: failure.reason }),
      actions: mapActions(failure.actions, (action, index): NoticeAction => ({
        id: action,
        label: actionLabel(action),
        onPress: () => onAction(action),
        prominent: index === 0 ? undefined : false,
        testID: action,
      })),
    };
  }
  return wait === null ? null : { kind: 'wait', key, title: wait, since };
}

/** The words of a Pane's keys that did not reach it, as the screen has them. */
export interface HeldKeysWords {
  /** The keys as typed, set in a terminal's type. */
  preview: string;
  reason: string;
  /** The Move to Composer button's label, or empty when there is none. */
  compose: string;
}

/**
 * Typed keys that did not reach their Pane. Held keys wait for the user's
 * answer, so they are an Event that one of its actions closes: Discard, Move
 * to Composer or Send. Discarded keys are news: an Event with Move to Composer
 * where the keys can still go there, and ✕.
 */
export function heldKeysNotice({
  key,
  kind,
  words,
  at = 0,
  onDiscard,
  onCompose,
  onSend,
  sendDisabled,
  onClose,
}: {
  key: string;
  kind: 'held' | 'discarded';
  words: HeldKeysWords;
  at?: number;
  onDiscard: () => void;
  onCompose: () => void;
  onSend: () => void;
  /** The Pane cannot take keys now, as after a lost link. */
  sendDisabled: boolean;
  onClose: () => void;
}): ScreenNotice {
  const base = { kind: 'event', key, title: words.preview, code: true, reason: words.reason, at } as const;
  const compose: NoticeAction = { id: 'compose', label: words.compose, prominent: false, onPress: onCompose, testID: 'input-compose' };
  if (kind === 'discarded') {
    return { ...base, close: { by: 'x', onClose, actions: words.compose === '' ? [] : [compose] } };
  }
  const discard: NoticeAction = { id: 'discard', label: 'Discard', prominent: false, onPress: onDiscard, testID: 'input-discard' };
  const send: NoticeAction = { id: 'send', label: 'Send', disabled: sendDisabled, onPress: onSend, testID: 'input-send' };
  return { ...base, close: { by: 'action', actions: words.compose === '' ? [discard, send] : [discard, compose, send] } };
}

/** The same actions in the form of a Banner's, one for one. */
function mapActions<A>(actions: OneTo3<A>, to: (action: A, index: number) => NoticeAction): OneTo3<NoticeAction> {
  return actions.map(to) as unknown as OneTo3<NoticeAction>;
}

/**
 * What the Host Screen says outside its rows: a wait is a Wait that starts
 * with the screen's wait, and the Host's refusal and the Host Problem are
 * Blockers with the one Try again of the screen.
 */
export function hostScreenNotice(
  notice: HostScreenNotice,
  { since, retrying, onRetry }: { since: number; retrying: boolean; onRetry: () => void },
): ScreenNotice {
  switch (notice.kind) {
    case 'wait':
      return { kind: 'wait', key: 'host-wait', title: notice.text, since };
    case 'refused':
      return hostProblemNotice({ key: 'host-refused', title: notice.message, reason: null, retrying, onRetry });
    case 'host-problem':
      return hostProblemNotice({ key: 'host-problem', title: notice.title, reason: notice.detail, retrying, onRetry });
  }
}
