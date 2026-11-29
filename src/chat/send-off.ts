import type { ConversationState } from './conversation-store';

/**
 * Why the Chat View's Composer cannot send now, or null when it can.
 *
 * While an Approval is open, the Agent waits for its answer, and a Send would
 * paste the message and press Enter into the Agent's own dialog. So Send is off
 * and the Draft stays. An open Approval is one the feed holds, or a `head`
 * whose Status is `blocked`: the Status says it before the Approval cards come.
 */
export function sendOffReason(conversation: ConversationState): string | null {
  const approvalOpen = conversation.status === 'blocked' || conversation.approvals.length > 0;
  return approvalOpen ? 'Answer the Approval first' : null;
}
