import { startingLine, type AgentStart } from './agent-start';
import type { ConversationState } from './conversation-store';

/**
 * How long the Chat View waits for an Approval card after the Status says
 * `blocked`. The hook starts with the Status, and its card is on the screen
 * within 1.5 s (issue 04's limit; the worst live time is 582 ms). The other
 * 0.5 s is for the gap between the Status and the hook's start. A card that
 * has not come by then will not come: the hook failed, or it ended because no
 * phone watched when it started.
 */
export const CARD_GRACE_MS = 2000;

/**
 * Where an open Approval is, for the Chat View's Composer, or `none` when no
 * Approval is open. `coming`: the Status is `blocked` and the card can still
 * come. `card`: the card is open. `terminal`: the Status has been `blocked` for
 * the grace time with no card, so the Agent's own dialog in the terminal is the
 * one place to answer it.
 */
export type ApprovalPlace = 'none' | 'coming' | 'card' | 'terminal';

/**
 * Where the open Approval is. `graceEnded` says that the Status has been
 * `blocked` with no card for `CARD_GRACE_MS`.
 */
export function approvalPlace(conversation: ConversationState, graceEnded: boolean): ApprovalPlace {
  if (conversation.approvals.length > 0) return 'card';
  if (conversation.status !== 'blocked') return 'none';
  return graceEnded ? 'terminal' : 'coming';
}

/**
 * Why the Chat View's Composer cannot send now, or null when it can. `toTerminal`
 * is set when the line is also the way to answer: a tap shows the Terminal View.
 */
export interface SendOff {
  line: string;
  toTerminal: (() => void) | null;
}

/**
 * Why the Composer cannot send to `conversation` now, or null when it can.
 * While the Agent's Chat Adapter cannot run, nothing reads a Say or answers
 * an Approval, so its reason comes before any Approval's. While the Pane shows
 * something else than the conversation, the Host's reason comes first too: a
 * paste would go to what the Pane shows.
 */
export function sendOffOf(conversation: ConversationState, graceEnded: boolean, toTerminal: () => void): SendOff | null {
  if (conversation.adapterFailure !== null) return { line: conversation.adapterFailure.reason, toTerminal: null };
  if (conversation.sendOff !== null) return { line: conversation.sendOff, toTerminal: null };
  return sendOffFor(approvalPlace(conversation, graceEnded), toTerminal);
}

/**
 * Send is off while an Approval is open, in each place: the Agent waits for its
 * answer, and a Send would paste the message and press Enter into the Agent's
 * own dialog. The Draft stays. With no card past the grace time, the line says
 * where the Approval is and takes the user there.
 */
export function sendOffFor(place: ApprovalPlace, toTerminal: () => void): SendOff | null {
  switch (place) {
    case 'none': return null;
    case 'coming':
    case 'card': return { line: 'Answer the Approval first', toTerminal: null };
    case 'terminal': return { line: 'The Approval is in the terminal · Answer in Terminal', toTerminal };
  }
}

/**
 * Send is off while the Agent starts: it reads no input before it has
 * reported, and a Say or paste would go to its start-up screen. The Chat View
 * says why, so the Composer's line only says what it waits for.
 */
export function startingSendOff({ agent }: AgentStart): SendOff {
  return { line: startingLine(agent), toTerminal: null };
}
