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
  | { kind: 'problem'; key: string; text: string; at: number; more: NoticeMore };
