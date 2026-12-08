import { useEffect, useState } from 'react';

import type { AgentStart } from '@/chat/agent-start';
import type { ConversationState } from '@/chat/conversation-store';
import { CARD_GRACE_MS, sendOffOf, startingSendOff, type SendOff } from '@/chat/send-off';
import { systemClock } from '@/lib/clock';

/**
 * Why the Chat View's Composer cannot send now, for the conversation of the
 * Pane `pane`, or null when it can (or when no Chat View shows). While the
 * Agent `start`s, Send is off before any Approval can be.
 *
 * The grace time counts from the moment the phone saw the Status `blocked` with
 * no card, not from when the Status began: the card of a live hook comes just
 * after the feed's `head`, also when the Chat View opens late. A Pane change, a
 * card, or a Status other than `blocked` starts the count again.
 */
export function useSendOff(pane: string, conversation: ConversationState | null, start: AgentStart | null, toTerminal: () => void): SendOff | null {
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
    const timer = systemClock.after(CARD_GRACE_MS, () => setEnded(wait));
    return () => systemClock.cancel(timer);
  }, [wait]);
  if (start !== null) return startingSendOff(start);
  if (conversation === null) return null;
  return sendOffOf(conversation, wait !== null && ended === wait, toTerminal);
}
