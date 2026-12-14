import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act, waitFor } from 'expo-router/testing-library';

import { threadRoute } from './chat-thread-route';

/**
 * A sub-agent's chat reads the Host's list of sub-agents from its Pane's feed, as the Host sends the list only there
 * (ADR 0131 of the desktop), and a sub-agent that it started opens with the Pane's conversation as its parent, as the
 * Host finds a nested one from there.
 */

type Subscription = { kind: string; payload: { pane?: string; thread?: { id: string; parent: string } }; cancelled: boolean; push: (item: unknown) => void };

it("draws a sub-agent's row from its Pane's list, and opens a nested one with the Pane's conversation as its parent", async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const hostId = app.hosts[0]!.id;
  app.hostServer.streams.conversation = [];
  const open = () => (app.hostServer.subscriptions as Subscription[]).filter((each) => each.kind === 'conversation' && !each.cancelled);
  const paneFeed = () => open().find((each) => each.payload.pane === '%1');
  const threadFeed = (id: string) => open().find((each) => each.payload.thread?.id === id);

  await act(async () => router.push({ pathname: '/hosts/[id]', params: { id: hostId } }));
  await act(async () => router.push(threadRoute({
    hostId, thread: { id: 'a', kind: 'claude', title: 'Find callers' }, parent: 'conv-1', pane: '%1', title: null, window: '@3',
  })));
  expect(app.pathname()).toBe('/chat-thread');
  expect(threadFeed('a')?.payload.thread).toMatchObject({ id: 'a', parent: 'conv-1' });

  await act(async () => {
    threadFeed('a')!.push({ head: { agent: 'claude', approvals: [], count: 1, id: 'a', status: null } });
    threadFeed('a')!.push({
      entry: {
        index: 0, role: 'tool_call', tool: 'Agent', call: 'toolu_n', turn: 1,
        text: '{"description":"Read the tests","subagent_type":"general-purpose"}', threads: [{ id: 'n', kind: 'claude', title: 'Read the tests' }],
      },
    });
    paneFeed()!.push({ head: { agent: 'claude', approvals: [], count: 0, id: 'conv-1', status: 'working' } });
    paneFeed()!.push({
      subagents: [
        { thread: 'a', title: 'Find callers', name: 'Explore', running: true, tools: 4 },
        { thread: 'n', parent: 'a', title: 'Read the tests', name: 'general-purpose', running: true, tools: 2, now: { tool: 'Bash', summary: 'make test' } },
      ],
    });
  });
  await waitFor(() => expect(app.chatRows()).toContainEqual(expect.objectContaining({
    kind: 'thread', name: 'Agent · general-purpose', title: 'Read the tests', live: 'Used 2 tools, now using Bash · make test',
  })));

  const row = app.chatRows().find((each) => each.kind === 'thread')!;
  await app.chatEvent({ type: 'openThread', key: row.key });
  expect(threadFeed('n')?.payload.thread).toMatchObject({ id: 'n', parent: 'conv-1' });
});
