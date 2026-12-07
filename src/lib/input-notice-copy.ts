import type { NoticeAction, ScreenNotice } from '@/domain/screen-notice';
import type { DiscardReason, HoldReason, InputNotice } from '@/tmux/input-lane';

/** The longest preview the card shows. A long paste is not for reading in a card. */
const PREVIEW_LENGTH = 120;

const HELD: Record<HoldReason, string> = {
  'risky-keys': 'it has Enter or a control key',
  stale: 'it was typed more than 30 seconds ago',
  'program-changed': 'the Pane runs another program now',
  'unsure-delivered': 'a part of it can be in the Pane already',
  unwitnessed: 'the Pane was not read before the break',
  unguarded: 'tmux on the Host is older than 3.2, and it can paste it two times',
  refused: 'tmux refused it',
  'verb-refused': 'it was typed for a new Pane, and tmux did not make one',
};

const DISCARDED: Record<DiscardReason, string> = {
  'pane-gone': 'the Pane is gone',
  'server-restarted': 'tmux started again on the Host',
  'pane-replaced': 'the Pane was started again',
};

/** Why the Lane threw keys away, as the end of a sentence. */
export const whyDiscarded = (reason: DiscardReason) => DISCARDED[reason];

export interface InputNoticeCopy {
  /** The keys, as typed. */
  preview: string;
  /** One line that says what became of them, and why. */
  reason: string;
  /**
   * The Move to Composer button, which names the keys that a Draft cannot
   * hold. Null when there is no button.
   */
  compose: string | null;
}

/** The notice the screen shows: the active Pane's first, else the oldest. A waiting one is not drawn. */
export function shownInputNotice(
  notices: readonly InputNotice[],
  activePaneId: string,
): Exclude<InputNotice, { kind: 'waiting' }> | null {
  const drawn = notices.flatMap((notice) => (notice.kind === 'waiting' ? [] : [notice]));
  return drawn.find((notice) => notice.paneId === activePaneId) ?? drawn[0] ?? null;
}

export function inputNoticeCopy(
  notice: Exclude<InputNotice, { kind: 'waiting' }>,
  activePaneId: string,
): InputNoticeCopy {
  const characters = [...notice.preview];
  const preview =
    characters.length > PREVIEW_LENGTH ? `${characters.slice(0, PREVIEW_LENGTH).join('')}…` : notice.preview;
  const elsewhere = notice.paneId !== activePaneId;
  if (notice.message) {
    const where = elsewhere ? 'For another Pane. ' : '';
    if (notice.kind === 'discarded') {
      // The Draft of another Pane can be of a Pane that is gone, which the user cannot open.
      return elsewhere
        ? { preview, reason: `${where}Message not sent: ${DISCARDED[notice.reason]}.`, compose: 'Move to Composer' }
        : { preview, reason: `Message not sent: ${DISCARDED[notice.reason]}. The Composer keeps it.`, compose: null };
    }
    const reason = `${where}Message not sent: ${heldReasons(notice)}.`;
    return { preview, reason, compose: composeLabel('Edit in Composer', notice) };
  }
  const where = elsewhere ? 'Typed in another Pane. ' : '';
  if (notice.kind === 'discarded') {
    const reason = `${where}Discarded: ${DISCARDED[notice.reason]}.`;
    return { preview, reason, compose: null };
  }
  return {
    preview,
    reason: `${where}Not sent: ${heldReasons(notice)}.`,
    compose: notice.draft.text === '' ? null : composeLabel('Move to Composer', notice),
  };
}

const heldReasons = (notice: Extract<InputNotice, { kind: 'held' }>) =>
  notice.reasons.map((reason) => HELD[reason]).join(', ');

function composeLabel(action: string, notice: Extract<InputNotice, { kind: 'held' }>): string {
  const { dropped } = notice.draft;
  return dropped.length === 0 ? action : `${action}, without ${dropped.join(' ')}`;
}

/**
 * Typed keys that did not reach their Pane, as a candidate notice. Held keys
 * wait for the user's answer, so they are an Event that one of its actions
 * closes: Discard, Move to Composer or Send. Discarded keys are news: an Event
 * with Move to Composer where the keys can still go there, and ✕. `at` is the
 * time of the keys, which orders the Event against a newer one.
 */
export function heldKeysNotice({
  key,
  kind,
  copy,
  at,
  onDiscard,
  onCompose,
  onSend,
  sendDisabled,
  onClose,
}: {
  key: string;
  kind: 'held' | 'discarded';
  copy: InputNoticeCopy;
  at: number;
  onDiscard: () => void;
  onCompose: () => void;
  onSend: () => void;
  /** The Pane cannot take keys now, as after a lost link. */
  sendDisabled: boolean;
  onClose: () => void;
}): ScreenNotice {
  const base = { kind: 'event', key, title: copy.preview, code: true, reason: copy.reason, at } as const;
  const compose: NoticeAction | null = copy.compose === null
    ? null
    : { id: 'compose', label: copy.compose, prominent: false, onPress: onCompose, testID: 'input-compose' };
  if (kind === 'discarded') {
    return { ...base, close: { by: 'x', onClose, actions: compose === null ? [] : [compose] } };
  }
  const discard: NoticeAction = { id: 'discard', label: 'Discard', prominent: false, onPress: onDiscard, testID: 'input-discard' };
  const send: NoticeAction = { id: 'send', label: 'Send', disabled: sendDisabled, onPress: onSend, testID: 'input-send' };
  return { ...base, close: { by: 'action', actions: compose === null ? [discard, send] : [discard, compose, send] } };
}
