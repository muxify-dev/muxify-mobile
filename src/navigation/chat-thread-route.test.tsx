import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { mockStack } from '@/test-support/toolbar';
import { HeaderTitleButton, type HeaderTitle } from '@/components/terminal-header';

import { readThreadParams, threadRoute, type ChatThreadParams } from './chat-thread-route';

jest.mock('expo-router', () => {
  return { Stack: { ...mockStack.Stack, Title: ({ children }: { children: React.ReactNode }) => children } };
});
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));

let renderer: ReactTestRenderer;
afterEach(async () => { await act(async () => renderer?.unmount()); });

const flaky = { id: 'agent-1', kind: 'claude', title: 'Find the flaky test' };

/** The thread screen's Header lines, after a tap on `thread` in the chat whose Header has `title`. */
async function threadHeader(thread: typeof flaky, title: HeaderTitle | null): Promise<string[]> {
  const route = threadRoute({ hostId: 'h', thread, parent: 'conv-1', pane: '%1', title, window: '@3' });
  if (typeof route === 'string') throw new Error('the route is not an object');
  const read = readThreadParams(route.params as Partial<ChatThreadParams>);
  await act(async () => {
    renderer = create(<HeaderTitleButton title={read?.title ?? null} colors={{ foreground: '#fff', dim: '#888' }} />);
  });
  return renderer.root.findAllByType(Text).map((node) => node.props.children);
}

it("has the sub-agent's name as the title, and the Topic with its Session as the dim line", async () => {
  expect(await threadHeader(flaky, { kind: 'topic', topic: 'Long', program: 'claude', session: 'Long/long' }))
    .toEqual(['Find the flaky test', 'Long', ' · ', 'Long/long']);
});

it("has the Session as the dim line for a Pane outside a Topic", async () => {
  expect(await threadHeader(flaky, { kind: 'session', session: 'work', program: 'claude' }))
    .toEqual(['Find the flaky test', 'work']);
});

it("names the sub-agent by its kind when its row has no title", async () => {
  expect(await threadHeader({ ...flaky, title: '' }, { kind: 'session', session: 'work', program: 'claude' }))
    .toEqual(['claude', 'work']);
});

it("keeps the Pane for a sub-agent opened from another sub-agent's chat", async () => {
  const parent: HeaderTitle = { kind: 'thread', name: 'Find the flaky test', topic: 'Long', session: 'Long/long' };
  expect(await threadHeader({ id: 'agent-2', kind: 'claude', title: 'Read the parser' }, parent))
    .toEqual(['Read the parser', 'Long', ' · ', 'Long/long']);
});

it("keeps the Pane's Window for the thread and for a thread opened from it", () => {
  const route = threadRoute({ hostId: 'h', thread: flaky, parent: 'conv-1', pane: '%1', title: null, window: '@3' });
  if (typeof route === 'string') throw new Error('the route is not an object');
  const params = route.params as Partial<ChatThreadParams>;
  expect(readThreadParams(params)?.window).toBe('@3');
  const nested = threadRoute({ hostId: 'h', thread: { ...flaky, id: 'agent-2' }, parent: 'conv-1', pane: '%1', title: null, window: readThreadParams(params)?.window ?? null });
  if (typeof nested === 'string') throw new Error('the route is not an object');
  expect(readThreadParams(nested.params as Partial<ChatThreadParams>)?.window).toBe('@3');
});

it('has no Window for a route from before threads had one', () => {
  expect(readThreadParams({ hostId: 'h', id: 'a', kind: 'claude', parent: 'p' })?.window).toBeNull();
});

it("keeps the Pane, whose feed has the list of sub-agents, and has none for a route from before it named one", () => {
  const route = threadRoute({ hostId: 'h', thread: flaky, parent: 'conv-1', pane: '%1', title: null, window: null });
  if (typeof route === 'string') throw new Error('the route is not an object');
  expect(readThreadParams(route.params as Partial<ChatThreadParams>)?.pane).toBe('%1');
  expect(readThreadParams({ hostId: 'h', id: 'a', kind: 'claude', parent: 'p' })?.pane).toBeNull();
});
