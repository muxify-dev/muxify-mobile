import { useMemo, useSyncExternalStore } from 'react';

import type { LeftEnd } from '@/domain/pending-action';
import { noticesOf, type NoticeAction, type ScreenNotice } from '@/domain/screen-notice';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { systemClock } from '@/lib/clock';

const say = speakingAs(deviceLog(), 'writes');

/**
 * The ends of writes whose sheet was closed before they ended (D2 B, N2).
 * A sheet's write goes on in its Outbox Lane when you leave the sheet; its end
 * comes to the screen under it as an Event, in the write's own words. The
 * screens that sheets open over draw these with `useLeftWriteNotices`.
 */
interface Left {
  id: number;
  at: number;
  end: LeftEnd;
  /** Opens the sheet again with the values that were sent. Only a refusal has it. */
  again?: () => void;
}

let next = 1;
let left: readonly Left[] = [];
const listeners = new Set<() => void>();

const change = (to: readonly Left[]) => {
  left = to;
  for (const listener of [...listeners]) listener();
};

/** Tells of the end of a write whose sheet is gone. `again` is what Edit again does. */
export function postLeftWrite(end: LeftEnd, again?: () => void): void {
  say(`a write whose sheet is gone ended: ${end.title}`);
  change([...left, { id: next++, at: systemClock.now(), end, again: end.how === 'refused' ? again : undefined }]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The Events of the writes you left, for the NoticeLayer of a screen that sheets open over. The newest shows first. */
export function useLeftWriteNotices(): ScreenNotice[] {
  const all = useSyncExternalStore(subscribe, () => left);
  return useMemo(() => noticesOf(...[...all].reverse().map((one): ScreenNotice => {
    const close = () => change(left.filter((each) => each.id !== one.id));
    const again: NoticeAction[] = one.again
      ? [{ id: 'edit-again', label: 'Edit again', onPress: () => { close(); one.again?.(); }, testID: 'edit-again' }]
      : [];
    return {
      kind: 'event',
      key: `left-write-${one.id}`,
      title: one.end.title,
      reason: one.end.reason,
      done: one.end.how === 'done',
      at: one.at,
      close: { by: 'x', onClose: close, actions: again.length ? [again[0]!] : [] },
    };
  })), [all]);
}

/** Forgets every Event, for a test. */
export function resetLeftWrites(): void {
  change([]);
}
