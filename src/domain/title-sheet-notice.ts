import type { DisconnectReason } from '@/tmux/disconnect-reason';
import { retries } from '@/tmux/link-watch';
import type { TopicView } from '@/topics/topic-detail';

import { hostProblemWords } from './cover';
import { hostProblemNotice, type ScreenNotice } from './screen-notice';

/**
 * The Title Sheet's one notice. A failed read has one button that tries it
 * again: every read of the Host, or the Topic read. A failed act has none.
 */
export type TitleSheetNotice =
  | { kind: 'read'; text: string; retry: 'host' | 'topic' }
  | { kind: 'act'; text: string; at: number };

/** The answer to the last tap that failed, and when. */
export interface ActError {
  message: string;
  at: number;
}

/**
 * The one thing the Title Sheet says went wrong, or null.
 *
 * An act the user started in the sheet comes first, because it answers the
 * last tap. Then the Host Problem, which also stands for every read that met
 * it, when the Host refused: a lost link that a retry can mend is the Link
 * Watch's Wait, not a Blocker (R9, R10). Last a Topic read that the Host refused.
 */
export function titleSheetNotice({
  actionError,
  problem,
  hostName,
  topic,
}: {
  actionError: ActError | undefined;
  problem: DisconnectReason | null;
  hostName: string;
  topic: TopicView | undefined;
}): TitleSheetNotice | null {
  if (actionError !== undefined) return { kind: 'act', text: actionError.message, at: actionError.at };
  // The Wait of the Link Watch stands for every read that met a lost link, so a Topic read that failed with it says nothing.
  if (problem !== null && retries(problem)) return null;
  if (problem !== null) {
    const { title, detail } = hostProblemWords(problem, hostName);
    return { kind: 'read', text: detail === null ? title : `${title}. ${detail}`, retry: 'host' };
  }
  if (topic?.kind === 'failed') return { kind: 'read', text: topic.error, retry: 'topic' };
  return null;
}

/**
 * The Title Sheet's notice as a Screen Notice, for the sheet's own layer: a
 * failed read is a Blocker with the one Try again, and the answer to the last
 * tap is an Event that its ✕ closes.
 */
export function titleSheetScreenNotice(
  notice: TitleSheetNotice | null,
  { retrying, onRetryHost, onRetryTopic, onClose }: {
    retrying: boolean; onRetryHost: () => void; onRetryTopic: () => void; onClose: () => void;
  },
): ScreenNotice | null {
  if (notice === null) return null;
  if (notice.kind === 'act') {
    return { kind: 'event', key: 'title-sheet-act', title: notice.text, at: notice.at, close: { by: 'x', onClose, actions: [] } };
  }
  return hostProblemNotice({
    key: 'title-sheet-read',
    title: notice.text,
    reason: null,
    retrying: notice.retry === 'host' && retrying,
    onRetry: notice.retry === 'host' ? onRetryHost : onRetryTopic,
  });
}
