import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AgentStart } from '@/chat/agent-start';
import type { Approval } from '@/chat/conversation';
import { emptyConversation, type ConversationState } from '@/chat/conversation-store';
import { CARD_GRACE_MS, type SendOff } from '@/chat/send-off';

import { useSendOff } from './use-send-off';

const state = (over: Partial<ConversationState>): ConversationState => ({ ...emptyConversation, id: 'c1', agent: 'claude', ...over });
const blocked = state({ status: 'blocked' });
const withCard = state({ status: 'blocked', approvals: [{ id: 'a1' } as Approval] });
const working = state({ status: 'working' });

const toTerminal = jest.fn();
let sendOff: SendOff | null;
let renderer: ReactTestRenderer;
function Screen({ pane = '%1', conversation, start = null }: { pane?: string; conversation: ConversationState | null; start?: AgentStart | null }) {
  const value = useSendOff(pane, conversation, start, toTerminal);
  useEffect(() => { sendOff = value; });
  return null;
}
const show = (conversation: ConversationState | null, pane?: string, start: AgentStart | null = null) => act(() => {
  if (renderer) renderer.update(<Screen pane={pane} conversation={conversation} start={start} />);
  else renderer = create(<Screen pane={pane} conversation={conversation} start={start} />);
});
const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
const line = () => sendOff?.line ?? null;

beforeEach(() => {
  jest.useFakeTimers();
  renderer = undefined as unknown as ReactTestRenderer;
});
afterEach(() => {
  act(() => renderer?.unmount());
  jest.useRealTimers();
});

it('says "Answer the Approval first" while the card can still come, and points to the terminal once the grace time ends', () => {
  show(blocked);
  expect(line()).toBe('Answer the Approval first');
  expect(sendOff?.toTerminal).toBeNull();

  wait(CARD_GRACE_MS - 1);
  expect(line()).toBe('Answer the Approval first');

  wait(1);
  expect(line()).toBe('The Approval is in the terminal · Answer in Terminal');
  sendOff?.toTerminal?.();
  expect(toTerminal).toHaveBeenCalledTimes(1);
});

it('never points to the terminal when the card comes within the grace time', () => {
  show(blocked);
  wait(500);
  show(withCard);
  wait(CARD_GRACE_MS * 2);
  expect(line()).toBe('Answer the Approval first');
  expect(sendOff?.toTerminal).toBeNull();
});

it('goes back to the card line when a late card comes, and lets the Composer send when the Status is no longer blocked', () => {
  show(blocked);
  wait(CARD_GRACE_MS);
  expect(line()).toBe('The Approval is in the terminal · Answer in Terminal');

  show(withCard);
  expect(line()).toBe('Answer the Approval first');

  show(blocked);
  wait(CARD_GRACE_MS);
  show(working);
  expect(sendOff).toBeNull();
});

it('counts the grace time again for each new blocked Status with no card', () => {
  show(blocked);
  wait(CARD_GRACE_MS);
  show(working);
  show(blocked);
  expect(line()).toBe('Answer the Approval first');
  wait(CARD_GRACE_MS);
  expect(line()).toBe('The Approval is in the terminal · Answer in Terminal');
});

it('counts the grace time again on a Pane change', () => {
  show(blocked, '%1');
  wait(CARD_GRACE_MS);
  show(blocked, '%2');
  expect(line()).toBe('Answer the Approval first');
});

it('turns nothing off with no conversation', () => {
  show(null);
  wait(CARD_GRACE_MS);
  expect(sendOff).toBeNull();
});

it('turns Send off while the Agent starts, with or without a conversation, and on again when it has started', () => {
  show(null, undefined, { agent: 'claude', since: null });
  expect(line()).toBe('Starting Claude Code…');
  expect(sendOff?.toTerminal).toBeNull();

  show(state({ status: null }), undefined, { agent: 'claude', since: null });
  expect(line()).toBe('Starting Claude Code…');

  show(state({ status: null }));
  expect(sendOff).toBeNull();
});
