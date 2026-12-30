/** Brief local work stays quiet until this delay passes. */
export const WAIT_SHOWS_AFTER_MS = 500;

/** A Note stays this long (D11). */
export const NOTE_STAYS_MS = 4000;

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

/** Only a result without a visible control needs a Banner. */
export type ScreenNotice =
  | { kind: 'event'; key: string; title: string; row?: string; reason?: string; code?: boolean; done?: boolean; at: number; close: EventClose }
  | { kind: 'note'; key: string; title: string; at: number; onGone: () => void };


/** An Event needs an answer. Among equal kinds the latest result wins. */
export function pickNotice(candidates: readonly ScreenNotice[], now: number): ScreenNotice | null {
  let best: ScreenNotice | null = null;
  for (const notice of candidates) {
    if (notice.kind === 'note' && now >= notice.at + NOTE_STAYS_MS) continue;
    if (!best || (notice.kind === best.kind ? notice.at >= best.at : notice.kind === 'event')) best = notice;
  }
  return best;
}

export function nextChange(candidates: readonly ScreenNotice[], now: number): number | null {
  let next: number | null = null;
  for (const item of candidates) {
    const end = item.at + NOTE_STAYS_MS;
    if (item.kind === 'note' && end > now && (next === null || next > end)) next = end;
  }
  return next;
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
 * The words tmux gave for a command that failed with nobody waiting on it: an
 * Event in a mono face with ✕. The Connection is fine, so nothing is blocked.
 */
export function troubleNotice(trouble: { text: string; at: number; note?: boolean } | null, onClose: () => void): ScreenNotice | null {
  if (trouble?.note) return { kind: 'note', key: `pane-trouble-note-${trouble.at}`, title: trouble.text, at: trouble.at, onGone: onClose };
  return trouble && { kind: 'event', key: 'pane-trouble', title: trouble.text, code: true, at: trouble.at, close: { by: 'x', onClose, actions: [] } };
}
