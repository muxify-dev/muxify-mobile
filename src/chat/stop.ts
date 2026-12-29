import { systemClock } from '@/lib/clock';

import type { ConversationState } from './conversation-store';
import { approvalPlace } from './send-off';

/**
 * Where one Stop request is. A tap on Stop sends Esc into the Pane through its
 * Lane, and Esc ends the turn of every built-in Agent, but not one of them says
 * so the same way. So the request is `sent` until the feed shows that the turn
 * ended: the Status left `working`, or Claude Code's Transcript got an
 * `interrupt` Entry while its Status stayed `working`. Then it is `stopped`,
 * and Stop stays away until a new turn starts, so the stale `working` does not
 * bring it back. `after` is the count of Entries at the tap, and `at` the
 * index of the interrupt Entry.
 */
export type StopState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sent'; readonly after: number }
  | { readonly kind: 'stopped'; readonly at: number };

export const STOP_IDLE: StopState = { kind: 'idle' };

/** What the Composer's round button shows for Stop: a button, the same button off ("Stopping…"), or nothing. */
export type StopButton = 'stop' | 'stopping' | 'needs-link' | null;

/**
 * How long a request waits for the feed. Esc that no Agent answered must not
 * leave "Stopping…" on the screen for good: after this time Stop is offered
 * again, if the Status still says `working`.
 */
export const STOP_PATIENCE_MS = 8000;

/**
 * Esc presses that one Stop request sends, by Agent. OpenCode takes two: the
 * first arms the interrupt, and the second, within 5 s, ends the turn. Every
 * other Agent takes one.
 */
const ESC_PRESSES: Readonly<Record<string, number>> = { opencode: 2 };

/** The wait between two Esc presses of one request, in ms. It is short so that both fall within OpenCode's 5 s. */
export const ESC_GAP_MS = 150;

export function escPresses(agent: string | null): number {
  return (agent !== null ? ESC_PRESSES[agent] : undefined) ?? 1;
}

/**
 * Whether Stop is on offer for `conversation`: the Agent works, no Approval is
 * open (Esc would answer its dialog), its Chat Adapter runs, the Pane shows the
 * conversation (Esc would go to what it shows instead), and it has no
 * `say` verb of its own, which would be the way to stop it if it had one.
 */
export function stopOffered(conversation: ConversationState): boolean {
  return conversation.status === 'working'
    && approvalPlace(conversation, false) === 'none'
    && conversation.adapterFailure === null
    && conversation.sendOff === null
    && !conversation.verbs.includes('say');
}

/** The state after a tap, with `conversation` as the tap found it. */
export function stopTapped(conversation: ConversationState): StopState {
  return { kind: 'sent', after: conversation.count };
}

/** The state after the feed moved. It is `state` itself when nothing changed. */
export function stopFed(state: StopState, conversation: ConversationState): StopState {
  switch (state.kind) {
    case 'idle': return state;
    case 'sent': {
      if (conversation.status !== 'working') return STOP_IDLE;
      const interrupt = conversation.entries.find((entry) => entry.meta === 'interrupt' && entry.index >= state.after);
      return interrupt ? { kind: 'stopped', at: interrupt.index } : state;
    }
    case 'stopped': {
      // A new turn: the Status moved on, or the user said something after the interrupt.
      const newTurn = conversation.status !== 'working'
        || conversation.entries.some((entry) => entry.index > state.at && entry.role === 'user' && entry.meta === null);
      return newTurn ? STOP_IDLE : state;
    }
  }
}

/** What the round button shows now. */
export function stopButton(state: StopState, offered: boolean): StopButton {
  switch (state.kind) {
    case 'idle': return offered ? 'stop' : null;
    case 'sent': return 'stopping';
    case 'stopped': return null;
  }
}

/**
 * One Stop request: Esc, as many times as the Agent needs, with a short wait
 * between. `press` is the Lane's key press that reaches the Pane from the
 * Scrollback too, and `wait` is injected for tests.
 */
export async function sendStop(
  agent: string | null,
  press: (key: string) => void,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => systemClock.after(ms, resolve)),
): Promise<void> {
  const count = escPresses(agent);
  for (let sent = 0; sent < count; sent += 1) {
    if (sent > 0) await wait(ESC_GAP_MS);
    press('Escape');
  }
}
