import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library';

import { ReactSheet } from '@/components/react-sheet';

import { threadRoute } from './chat-thread-route';

type Subscription = { payload: { thread?: { id: string } }; push: (item: unknown) => void };

it("gives the reason of a sub-agent's chat that stopped in a sheet, and Back leaves the chat when the sheet is gone", async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  app.hostServer.streams.conversation = [];
  await act(async () => router.push(threadRoute({
    hostId: app.hosts[0]!.id, thread: { id: 'a', kind: 'claude', title: 'Find callers' }, parent: 'conv-1', pane: '%1', title: { kind: 'session', session: 'work', program: null }, window: '@3',
  })));
  const feed = (app.hostServer.subscriptions as Subscription[]).find((each) => each.payload.thread?.id === 'a')!;
  await act(async () => feed.push({
    head: { agent: 'claude', approvals: [], count: 0, id: 'a', status: null, adapter_failure: 'exit status 1: boom', adapter_restarts: false },
  }));

  await act(async () => fireEvent.press(screen.getByTestId('header-doing')));
  expect(screen.getByText('exit status 1: boom')).toBeTruthy();
  const sheets = () => screen.UNSAFE_getAllByType(ReactSheet);
  const reason = sheets().findIndex((each) => each.props.isPresented);
  await act(async () => fireEvent.press(screen.getByText('Back')));
  expect(app.pathname()).toBe('/chat-thread');
  await act(async () => sheets()[reason]!.props.onDismissed());
  await waitFor(() => expect(app.pathname()).toBe('/'));
});
