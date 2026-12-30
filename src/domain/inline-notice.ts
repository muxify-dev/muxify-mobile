import type { NoticeAction } from './screen-notice';

export interface NoticeMore {
  title: string;
  reason?: string;
  code?: boolean;
  actions: readonly NoticeAction[];
}

/** A message that takes the place of the usual words on one line. */
export type InlineNotice =
  | { kind: 'note'; text: string }
  | { kind: 'busy'; key: string; text: string; since: number; more?: NoticeMore }
  | { kind: 'problem'; key: string; text: string; at: number; more: NoticeMore }
  | { kind: 'pick'; key: string; text: string; since: number; cancel: () => void }
  | { kind: 'pick-failed'; key: string; text: string; at: number };

/** A header can also show the result of a row action while its sheet is open. */
export type SheetMessage = InlineNotice | import('./screen-notice').ScreenNotice;

export function sheetMessages(...items: (SheetMessage | null)[]): SheetMessage[] {
  return items.filter((item) => item !== null);
}

export function readProblem(key: string, title: string, retrying: boolean, onPress: () => void, reason?: string): InlineNotice {
  return retrying ? { kind: 'busy', key, text: 'Trying again…', since: 0 }
    : { kind: 'problem', key, text: title + ' · Try again', at: 0,
        more: { title, reason, actions: [{ id: 'try-again', label: 'Try again', onPress }] } };
}
