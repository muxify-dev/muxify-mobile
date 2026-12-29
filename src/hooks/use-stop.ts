import { useCallback, useEffect, useState } from 'react';

import type { ConversationState } from '@/chat/conversation-store';
import {
  STOP_IDLE, STOP_PATIENCE_MS, sendStop, stopButton, stopFed, stopOffered, stopTapped, type StopButton, type StopState,
} from '@/chat/stop';
import { systemClock } from '@/lib/clock';

/**
 * The Chat View's Stop, for the conversation of the Pane named by `key`. It
 * follows the feed (see StopState) and starts again for another Pane or
 * conversation. `press` sends one key into the Pane; Stop never offers itself
 * while `connected` is false, because an Esc held for the Connection would
 * land in a turn that Stop was not meant for.
 */
export function useStop(
  key: string,
  conversation: ConversationState | null,
  connected: boolean,
  press: (key: string) => void,
): { button: StopButton; stop(): void } {
  const scope = `${key}\u0000${conversation?.id ?? ''}`;
  const [held, setHeld] = useState<{ scope: string; state: StopState }>({ scope, state: STOP_IDLE });
  const current = held.scope === scope ? held.state : STOP_IDLE;
  const next = conversation === null ? current : stopFed(current, conversation);
  if (next !== current || held.scope !== scope) setHeld({ scope, state: next });

  const waiting = next.kind === 'sent';
  useEffect(() => {
    if (!waiting) return;
    const timer = systemClock.after(STOP_PATIENCE_MS, () => setHeld((now) => now.scope === scope ? { scope, state: STOP_IDLE } : now));
    return () => systemClock.cancel(timer);
  }, [waiting, scope]);

  const stop = useCallback(() => {
    if (conversation === null || next.kind !== 'idle' || !connected || !stopOffered(conversation)) return;
    setHeld({ scope, state: stopTapped(conversation) });
    void sendStop(conversation.agent, press);
  }, [conversation, connected, next.kind, press, scope]);

  const offered = conversation !== null && stopOffered(conversation);
  if (offered && !connected) return { button: 'needs-link', stop };
  return { button: stopButton(next, offered), stop };
}
