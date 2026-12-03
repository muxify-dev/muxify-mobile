import React, { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { fakeHostServer } from '@/test-support/fake-host-server';

import { paneHasAgent, useConversation, type PaneConversation } from './use-conversation';

const SENTINEL = 'SENTINEL-ENTRY-TEXT';
const mockLines: string[] = [];
const mockHost = fakeHostServer();

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (_tag: string, text: string) => mockLines.push(text) }) }));
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => ({
    hostServer: () => mockHost.server,
    subscribeListing: () => () => {},
    subscribeLifecycle: () => () => {},
  }),
}));

const head = { head: { agent: 'claude', approvals: [], count: 2, id: 'c1', status: 'working' } };
const entry = (index: number) => ({ entry: { index, role: 'assistant', text: SENTINEL, turn: 1 } });
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

let renderer: ReactTestRenderer;
let feed: PaneConversation;
function Probe(props: { pane: string | null; active: boolean; watch: boolean }) {
  const value = useConversation('h1', props.pane === null ? null : { pane: props.pane }, { active: props.active, watch: props.watch }).feed;
  useEffect(() => { feed = value; });
  return null;
}
const show = (props: React.ComponentProps<typeof Probe>) => act(async () => { renderer.update(<Probe {...props} />); });

beforeEach(() => {
  mockHost.become({ kind: 'live', build: 'muxify 1', protocol: 2, conversation: true });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockLines.length = 0;
  mockHost.subscriptions.length = 0;
  mockHost.streams.conversation = [head, entry(0), entry(1)];
});
afterEach(() => act(async () => renderer?.unmount()));

it('follows the active Pane, and its head says that an Agent runs there', async () => {
  await act(async () => { renderer = create(<Probe pane="%1" active watch={false} />); });
  await settle();
  expect(mockHost.subscriptions.map((each) => each.payload)).toEqual([{ pane: '%1', after: null, have: null, watch: false }]);
  expect(feed).toMatchObject({ kind: 'following', conversation: { agent: 'claude', entries: [{ index: 0 }, { index: 1 }] } });
  expect(paneHasAgent(feed)).toBe(true);
});

it('follows nothing while the screen is not active, and says it waits', async () => {
  await act(async () => { renderer = create(<Probe pane="%9" active={false} watch />); });
  await settle();
  expect(mockHost.subscriptions).toEqual([]);
  expect(feed).toEqual({ kind: 'waiting' });
  expect(paneHasAgent(feed)).toBe(false);
});

it('watches only while the Chat View shows the Pane, and asks again for only what came after', async () => {
  mockHost.streams.conversation = [head, entry(0), entry(1)];
  await act(async () => { renderer = create(<Probe pane="%2" active watch={false} />); });
  await settle();
  await show({ pane: '%2', active: true, watch: true });
  await settle();
  expect(mockHost.subscriptions.map((each) => each.payload)).toEqual([
    { pane: '%2', after: null, have: null, watch: false },
    { pane: '%2', after: 1, have: 'c1', watch: true },
  ]);
  expect(mockHost.subscriptions[0]!.cancelled).toBe(true);
});

it('stops watching at the switch to the Terminal View: it asks again with the cursor, and keeps the Entries it holds', async () => {
  await act(async () => { renderer = create(<Probe pane="%7" active watch />); });
  await settle();
  // The Host sends only what came after the cursor: here, nothing.
  mockHost.streams.conversation = [head];
  await show({ pane: '%7', active: true, watch: false });
  await settle();
  expect(mockHost.subscriptions.map((each) => each.payload)).toEqual([
    { pane: '%7', after: null, have: null, watch: false },
    { pane: '%7', after: 1, have: 'c1', watch: true },
    { pane: '%7', after: 1, have: 'c1', watch: false },
  ]);
  expect(mockHost.subscriptions[1]!.cancelled).toBe(true);
  expect(feed).toMatchObject({ kind: 'following', conversation: { entries: [{ index: 0 }, { index: 1 }] } });
});

it('dates the Status of a held Pane from the Entry that came while the phone was away', async () => {
  await act(async () => { renderer = create(<Probe pane="%8" active watch={false} />); });
  await settle();
  expect(feed).toMatchObject({ kind: 'following', conversation: { status: 'working' } });
  await show({ pane: '%8', active: false, watch: false });

  const at = new Date(Date.now() - 40 * 60_000).toISOString();
  mockHost.streams.conversation = [
    { head: { ...head.head, count: 3, status: 'done' } },
    { entry: { ...entry(2).entry, at } },
  ];
  await show({ pane: '%8', active: true, watch: false });
  await settle();

  expect(feed).toMatchObject({ kind: 'following', conversation: { status: 'done' }, statusSince: Date.parse(at) });
});

it('watches only once the head says an Agent runs, as the Chat View shows a new Pane', async () => {
  await act(async () => { renderer = create(<Probe pane="%5" active watch />); });
  await settle();
  expect(mockHost.subscriptions.map((each) => each.payload)).toEqual([
    { pane: '%5', after: null, have: null, watch: false },
    { pane: '%5', after: 1, have: 'c1', watch: true },
  ]);
});

it('never watches a Pane whose head has no Agent', async () => {
  mockHost.streams.conversation = [{ head: { agent: null, approvals: [], count: 0, id: null, status: null } }];
  await act(async () => { renderer = create(<Probe pane="%6" active watch />); });
  await settle();
  expect(mockHost.subscriptions.map((each) => each.payload)).toEqual([{ pane: '%6', after: null, have: null, watch: false }]);
});

it('says no Agent for a head with none', async () => {
  mockHost.streams.conversation = [{ head: { agent: null, approvals: [], count: 0, id: null, status: null } }];
  await act(async () => { renderer = create(<Probe pane="%3" active watch={false} />); });
  await settle();
  expect(feed.kind).toBe('following');
  expect(paneHasAgent(feed)).toBe(false);
});

it('writes no Entry text to the Log', async () => {
  await act(async () => { renderer = create(<Probe pane="%4" active watch />); });
  await settle();
  expect(mockLines.length).toBeGreaterThan(0);
  expect(mockLines.join('\n')).not.toContain(SENTINEL);
});
