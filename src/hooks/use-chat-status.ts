import type { ConversationState } from '@/chat/conversation-store';
import type { InlineNotice } from '@/domain/inline-notice';

import { useReadRetry, type RetriedRead } from './use-read-retry';

/**
 * What a chat says in the second line of its screen's title: that its Chat Adapter stopped, or that a read of its
 * Entries is slow or failed. While the chat is not `shown` it says nothing, and its waits do not count.
 */
export function useChatStatus({ chatKey, shown, read, loading, adapter, review }: {
  /** The chat that the read is of: another chat forgets a retry of this one. */
  chatKey: string | null;
  shown: boolean;
  read: RetriedRead;
  /** The chat has no row yet and waits for its first ones. */
  loading: boolean;
  adapter: ConversationState['adapterFailure'];
  review: () => void;
}): InlineNotice | undefined {
  const { says, retry } = useReadRetry({ ...read, isPending: shown && (loading || read.isPending) }, chatKey);
  if (!shown) return undefined;
  if (adapter) {
    return { kind: 'problem', key: 'chat-adapter', text: 'Chat stopped · Review', at: 0,
      more: { title: 'The chat stopped', reason: adapter.reason, actions: [{ id: 'review', label: 'Review', onPress: review }] } };
  }
  switch (says) {
    case 'failed':
      return { kind: 'problem', key: 'chat-read', text: 'Read failed · Try again', at: 0,
        more: { title: 'Read failed', reason: read.error?.reason, actions: [{ id: 'try-again', label: 'Try again', onPress: retry }] } };
    case 'loading':
      return { kind: 'busy', key: 'chat-read', text: loading ? 'Loading chat…' : 'Loading earlier…', since: 0 };
    case 'trying':
    case 'slow':
      return { kind: 'busy', key: 'chat-read', text: says === 'slow' ? 'Still trying…' : 'Trying again…', since: 0 };
    case null:
      return undefined;
  }
}
