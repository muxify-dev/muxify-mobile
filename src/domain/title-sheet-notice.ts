import type { DisconnectReason } from '@/tmux/disconnect-reason';
import { retries } from '@/tmux/link-watch';
import type { TopicView } from '@/topics/topic-detail';

import { hostProblemWords } from './cover';
import { readProblem, type SheetMessage } from './inline-notice';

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
 * it. A Topic refusal comes last.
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
  // The Link Watch reports a lost link once for all affected reads.
  if (problem !== null && retries(problem)) return null;
  if (problem !== null) {
    const { title, detail } = hostProblemWords(problem, hostName);
    return { kind: 'read', text: detail === null ? title : `${title}. ${detail}`, retry: 'host' };
  }
  if (topic?.kind === 'failed') return { kind: 'read', text: topic.error, retry: 'topic' };
  return null;
}

export function titleSheetScreenNotice(
  notice: TitleSheetNotice | null,
  { retrying, onRetryHost, onRetryTopic, onClose }: {
    retrying: boolean; onRetryHost: () => void; onRetryTopic: () => void; onClose: () => void;
  },
): SheetMessage | null {
  if (notice === null) return null;
  if (notice.kind === 'act') {
    return { kind: 'event', key: 'title-sheet-act', title: notice.text, at: notice.at, close: { by: 'x', onClose, actions: [] } };
  }
  return readProblem('title-sheet-read', notice.text, notice.retry === 'host' && retrying,
    notice.retry === 'host' ? onRetryHost : onRetryTopic);
}
