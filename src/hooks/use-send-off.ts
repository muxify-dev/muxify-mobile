import { useEffect, useState } from 'react';

import type { ConversationState } from '@/chat/conversation-store';
import { approvalPlace, CARD_GRACE_MS, sendOffFor, type SendOff } from '@/chat/send-off';

/**
 * Why the Chat View's Composer cannot send now, for the conversation of the
 * Pane `pane`, or null when it can (or when no Chat View shows).
 *
 * The grace time counts from the moment the phone saw the Status `blocked` with
 * no card, not from when the Status began: the card of a live hook comes just
 * after the feed's `head`, also when the Chat View opens late. A Pane change, a
 * card, or a Status other than `blocked` starts the count again.
 */
export function useSendOff(pane: string, conversation: ConversationState | null, toTerminal: () => void): SendOff | null {
  const noCard = conversation !== null && conversation.status === 'blocked' && conversation.approvals.length === 0;
  const wait = noCard ? `${pane}\u0000${conversation.id ?? ''}` : null;
  const [ended, setEnded] = useState<string | null>(null);
  const [lastWait, setLastWait] = useState(wait);
  if (lastWait !== wait) {
    setLastWait(wait);
    setEnded(null);
  }
  useEffect(() => {
    if (wait === null) return;
    const timer = setTimeout(() => setEnded(wait), CARD_GRACE_MS);
    return () => clearTimeout(timer);
  }, [wait]);
  if (conversation === null) return null;
  return sendOffFor(approvalPlace(conversation, wait !== null && ended === wait), toTerminal);
}
