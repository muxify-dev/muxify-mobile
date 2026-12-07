import type { ScreenNotice } from '@/domain/screen-notice';

import type { AdapterFailure } from './conversation';

/**
 * The Agent's Chat Adapter cannot run: a Blocker over the chat, whose one
 * action is the way out, with "Restarting…" while the Host waits to start the
 * Adapter again.
 */
export function chatAdapterNotice(failure: AdapterFailure, leave: { label: string; onPress: () => void }): ScreenNotice {
  return {
    kind: 'blocker',
    key: 'chat-adapter',
    title: failure.reason,
    ...(failure.restarts ? { reason: 'Restarting…' } : {}),
    actions: [{ id: 'leave', label: leave.label, onPress: leave.onPress, testID: 'chat-leave' }],
  };
}
