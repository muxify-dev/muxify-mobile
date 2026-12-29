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
