import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { Entry } from '@/chat/conversation';
import { emptyConversation, type ConversationState } from '@/chat/conversation-store';
import { STOP_PATIENCE_MS } from '@/chat/stop';

import { useStop } from './use-stop';

const conversation = (over: Partial<ConversationState> = {}): ConversationState =>
  ({ ...emptyConversation, id: 'c1', agent: 'claude', status: 'working', count: 4, ...over });

let renderer: ReactTestRenderer;
let shown: ReturnType<typeof useStop>;
const press = jest.fn();

function Probe({ pane, feed, connected = true }: { pane: string; feed: ConversationState | null; connected?: boolean }) {
  const value = useStop(pane, feed, connected, press);
  useEffect(() => { shown = value; });
  return null;
}
const mount = (feed: ConversationState | null, pane = '%1', connected = true) =>
  act(async () => { renderer = create(<Probe pane={pane} feed={feed} connected={connected} />); });
const feed = (next: ConversationState | null, pane = '%1') => act(async () => { renderer.update(<Probe pane={pane} feed={next} />); });

beforeEach(() => { press.mockClear(); jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

it('sends one Esc for a tap, shows Stopping…, and ends when the Status leaves working', async () => {
  await mount(conversation());
  expect(shown.button).toBe('stop');

  await act(async () => { shown.stop(); });
  expect(press.mock.calls).toEqual([['Escape']]);
  expect(shown.button).toBe('stopping');

  await act(async () => { shown.stop(); });
  expect(press).toHaveBeenCalledTimes(1);

  await feed(conversation({ status: 'done' }));
  expect(shown.button).toBeNull();
  await feed(conversation({ status: 'working' }));
  expect(shown.button).toBe('stop');
});

it('keeps Stop away after a Claude Code interrupt Entry, though the Status stays working', async () => {
  await mount(conversation());
  await act(async () => { shown.stop(); });
  const interrupt = { index: 4, role: 'user', meta: 'interrupt' } as Entry;
  await feed(conversation({ count: 5, entries: [interrupt] }));
  expect(shown.button).toBeNull();
  await feed(conversation({ count: 6, entries: [interrupt, { index: 5, role: 'user', meta: null } as Entry] }));
  expect(shown.button).toBe('stop');
});

it('offers Stop again when no Agent answered the Esc in time', async () => {
  await mount(conversation());
  await act(async () => { shown.stop(); });
  expect(shown.button).toBe('stopping');
  await act(async () => { jest.advanceTimersByTime(STOP_PATIENCE_MS); });
  expect(shown.button).toBe('stop');
});

it('shows why Stop is unavailable while disconnected, and starts again for another Pane', async () => {
  await mount(conversation(), '%1', false);
  expect(shown.button).toBe('needs-link');
  await act(async () => { shown.stop(); });
  expect(press).not.toHaveBeenCalled();

  await act(async () => { renderer.update(<Probe pane="%1" feed={conversation()} />); });
  await act(async () => { shown.stop(); });
  expect(shown.button).toBe('stopping');
  await feed(conversation(), '%2');
  expect(shown.button).toBe('stop');
});
