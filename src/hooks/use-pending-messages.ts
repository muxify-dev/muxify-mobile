import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import type { ConversationState } from '@/chat/conversation-store';
import { stillPending, type PendingMessage } from '@/chat/pending';
import type { Composer } from '@/composer/composer';
import { bubbleOf, type Bubble } from '@/composer/handoff';

const NONE: readonly Bubble[] = [];

/**
 * The Pending Messages of the Pane that the Chat View draws. The Composer
 * keeps them; each change of the Pane's conversation drops the ones that its
 * Transcript now has. The rows use the same rule at once, so no frame shows
 * a message both as an Entry and as a Pending Message.
 */
export function usePendingMessages(composer: Composer | null, paneId: string, conversation: ConversationState | null): readonly PendingMessage[] {
  const subscribe = useCallback((changed: () => void) => composer?.subscribe(changed) ?? (() => {}), [composer]);
  const held = useSyncExternalStore(subscribe, () => composer?.pending(paneId) ?? NONE);
  useEffect(() => {
    if (composer !== null && conversation !== null) composer.reconcile(paneId, conversation);
  }, [composer, paneId, conversation]);
  return useMemo(() => {
    const shown = held.flatMap((one) => bubbleOf(one) ?? []);
    return conversation === null ? shown : stillPending(shown, conversation);
  }, [held, conversation]);
}
