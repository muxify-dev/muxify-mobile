import type { Approval } from './conversation';
import { emptyConversation, type ConversationState } from './conversation-store';
import { approvalPlace, sendOffFor, sendOffOf } from './send-off';

const state = (over: Partial<ConversationState>): ConversationState => ({ ...emptyConversation, id: 'c1', agent: 'claude', ...over });
const card = { id: 'a1' } as Approval;

describe('approvalPlace', () => {
  it('has no Approval while the Agent works, ended its turn, or has no turn yet', () => {
    for (const status of ['working', 'done', 'failed', null] as const) {
      expect(approvalPlace(state({ status }), false)).toBe('none');
      expect(approvalPlace(state({ status }), true)).toBe('none');
    }
  });

  it('waits for the card while the Status is blocked and the grace time runs', () => {
    expect(approvalPlace(state({ status: 'blocked' }), false)).toBe('coming');
  });

  it('puts the Approval in the terminal when the grace time ends with no card', () => {
    expect(approvalPlace(state({ status: 'blocked' }), true)).toBe('terminal');
  });

  it('puts the Approval on its card while the feed holds one, whatever the Status says', () => {
    expect(approvalPlace(state({ status: 'blocked', approvals: [card] }), true)).toBe('card');
    expect(approvalPlace(state({ status: 'working', approvals: [card] }), false)).toBe('card');
  });

  it('puts a Codex Approval on its card, also a read-only question, and has none once an interrupt closed it', () => {
    const codex = (over: Partial<ConversationState>) => state({ agent: 'codex', status: 'blocked', ...over });
    expect(approvalPlace(codex({ approvals: [{ ...card, terminal: 'blocked' }] }), true)).toBe('card');
    expect(approvalPlace(codex({ approvals: [{ ...card, kind: 'question', terminal: 'live' }] }), true)).toBe('card');
    // Esc in the Codex terminal ends the turn: the feed closes the card by interrupt, and the Status is no longer blocked.
    expect(approvalPlace(codex({ status: 'done', approvals: [] }), true)).toBe('none');
  });
});

describe('sendOffFor', () => {
  const toTerminal = () => {};

  it('lets the Composer send when no Approval is open', () => {
    expect(sendOffFor('none', toTerminal)).toBeNull();
  });

  it('turns Send off with no way out while the card comes or is open: the card is the way', () => {
    expect(sendOffFor('coming', toTerminal)).toEqual({ line: 'Answer the Approval first', toTerminal: null });
    expect(sendOffFor('card', toTerminal)).toEqual({ line: 'Answer the Approval first', toTerminal: null });
  });

  it('keeps Send off and points to the terminal when no card came', () => {
    expect(sendOffFor('terminal', toTerminal)).toEqual({ line: 'The Approval is in the terminal · Answer in Terminal', toTerminal });
  });
});

describe('sendOffOf', () => {
  it('keeps Send on during an Auto-review: the Agent works and no dialog is open', () => {
    expect(sendOffOf(state({ agent: 'codex', status: 'working', autoReview: true }), true, () => {})).toBeNull();
  });

  const toTerminal = () => {};

  it('turns Send off with the reason while the Chat Adapter cannot run, before any Approval', () => {
    const failure = { reason: 'The Adapter exited with status 1: boom', restarts: true };
    expect(sendOffOf(state({ agent: 'membr', adapterFailure: failure, status: 'blocked', approvals: [card] }), true, toTerminal))
      .toEqual({ line: 'The Adapter exited with status 1: boom', toTerminal: null });
  });

  it('turns Send off with the reason of the Host while the Pane shows something else, before any Approval', () => {
    expect(sendOffOf(state({ sendOff: 'Claude Code shows its agent list', status: 'blocked', approvals: [card] }), true, toTerminal))
      .toEqual({ line: 'Claude Code shows its agent list', toTerminal: null });
  });

  it('lets the Composer send once the Adapter runs, and keeps the Approval rule', () => {
    expect(sendOffOf(state({ agent: 'membr' }), false, toTerminal)).toBeNull();
    expect(sendOffOf(state({ agent: 'membr', approvals: [card] }), false, toTerminal)?.line).toBe('Answer the Approval first');
  });
});
