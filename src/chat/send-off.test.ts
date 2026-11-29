import type { Approval } from './conversation';
import { emptyConversation, type ConversationState } from './conversation-store';
import { sendOffReason } from './send-off';

const state = (over: Partial<ConversationState>): ConversationState => ({ ...emptyConversation, id: 'c1', agent: 'claude', ...over });

describe('sendOffReason', () => {
  it('lets the Composer send while the Agent works, ended its turn, or has no turn yet', () => {
    for (const status of ['working', 'done', 'failed', null] as const) expect(sendOffReason(state({ status }))).toBeNull();
  });

  it('turns Send off while the Status is blocked', () => {
    expect(sendOffReason(state({ status: 'blocked' }))).toBe('Answer the Approval first');
  });

  it('turns Send off while the feed holds an open Approval', () => {
    const approval = { id: 'a1' } as Approval;
    expect(sendOffReason(state({ status: 'working', approvals: [approval] }))).toBe('Answer the Approval first');
  });
});
