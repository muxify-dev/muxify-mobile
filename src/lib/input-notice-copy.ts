import type { NoticeAction, ScreenNotice } from '@/domain/screen-notice';
import type { DiscardReason, HoldReason, InputNotice } from '@/outbox/key-lane';

/** The longest preview the card shows. A long paste is not for reading in a card. */
const PREVIEW_LENGTH = 120;

const HELD: Record<HoldReason, string> = {
  'risky-keys': 'it has Enter or a control key',
  stale: 'it was typed at least 30 seconds ago',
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
  /** The message preview or the loss count. */
  preview: string;
  /** One line that says what became of them, and why. */
  reason: string;
  /**
   * The action to edit or move a Composer message, if available.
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
  if (notice.kind === 'lost') {
    const words: string[] = [];
    if (notice.count === 1) words.push('1 key was not sent. Type it again.');
    if (notice.count > 1) words.push(`${notice.count} keys were not sent. Type them again.`);
    if (notice.paste) words.push('A paste was not sent. Paste it again.');
    return { preview: words.join(' '), reason: notice.paneId === activePaneId ? '' : 'Typed in another Pane.', compose: null };
  }
  const characters = [...notice.preview];
  const preview =
    characters.length > PREVIEW_LENGTH ? `${characters.slice(0, PREVIEW_LENGTH).join('')}…` : notice.preview;
  const elsewhere = notice.paneId !== activePaneId;
  const where = elsewhere ? 'For another Pane. ' : '';
  if (notice.kind === 'discarded') {
    return elsewhere
      ? { preview, reason: `${where}Message not sent: ${DISCARDED[notice.reason]}.`, compose: 'Move to Composer' }
      : { preview, reason: `Message not sent: ${DISCARDED[notice.reason]}. The Composer keeps it.`, compose: null };
  }
  return { preview, reason: `${where}Message not sent: ${heldReasons(notice)}.`, compose: 'Edit in Composer' };
}

const heldReasons = (notice: Extract<InputNotice, { kind: 'held' }>) =>
  notice.reasons.map((reason) => HELD[reason]).join(', ');

/** Only Composer messages have actions. A loss notice can only close. */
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
  kind: 'held' | 'discarded' | 'lost';
  copy: InputNoticeCopy;
  at: number;
  onDiscard: () => void;
  onCompose: () => void;
  onSend: () => void;
  /** The Pane cannot take keys now, as after a lost link. */
  sendDisabled: boolean;
  onClose: () => void;
}): ScreenNotice {
  const base = { kind: 'event', key, title: copy.preview, code: kind !== 'lost', reason: copy.reason || undefined, at } as const;
  const compose: NoticeAction | null = copy.compose === null
    ? null
    : { id: 'compose', label: copy.compose, prominent: false, onPress: onCompose, testID: 'input-compose' };
  if (kind !== 'held') {
    return { ...base, close: { by: 'x', onClose, actions: compose === null ? [] : [compose] } };
  }
  const discard: NoticeAction = { id: 'discard', label: 'Discard', prominent: false, onPress: onDiscard, testID: 'input-discard' };
  const send: NoticeAction = { id: 'send', label: 'Send', disabled: sendDisabled, onPress: onSend, testID: 'input-send' };
  return { ...base, close: { by: 'action', actions: compose === null ? [discard, send] : [discard, compose, send] } };
}
