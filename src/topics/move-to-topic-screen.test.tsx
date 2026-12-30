import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { Button, TextField } from '@expo/ui/swift-ui';

import MoveToTopicScreen, { type MoveToTopicParams } from '@/app/move-to-topic';
import { noticeButton } from '@/test-support/notice';
import { fakeHostServer, lost, refused, snapshotPush } from '@/test-support/fake-host-server';
import { automaticCheck, finishStatus } from '@/test-support/sheet';
import { toolbarButton, toolbarSide } from '@/test-support/toolbar';

let mockServer = fakeHostServer();
const mockParams = { hostId: 'host', session: '$3', name: 'scratch' } as MoveToTopicParams;
const mockBack = jest.fn();
const mockMovedIntoTopic = jest.fn();
let mockAttachedHost: string | null = null;
const TOPICS = [{ id: 'ship', label: 'Ship', state: 'live' }, { id: 'dock', label: 'Dock' }];
let mockListing: object | null = snapshotPush({ topics: TOPICS, sessions: [{ id: '$3', name: 'scratch' }] });
/** The sheet's hold of the Host, as `useHostListing` reports it. */
let mockHold: { topics: { kind: string; error?: string }; problem: null; retry: jest.Mock; retrying: boolean };
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => ({
  ...require('@/test-support/toolbar').mockStack,
  useFocusEffect: (run: () => void) => require('react').useEffect(run, [run]), useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@expo/ui/swift-ui', () => {
  const React = require('react');
  return {
    Button: 'Button', Form: 'Form', Host: 'Host', HStack: 'HStack', Image: 'Image', LabeledContent: 'LabeledContent', ProgressView: 'ProgressView',
    Section: ({ header, children }: { header?: React.ReactNode; children: React.ReactNode }) => jest.requireActual('react').createElement('Section', null, header, children), Spacer: 'Spacer', Text: 'Text', TextField: 'TextField',
    useNativeState: (value: string) => React.useRef({ value }).current,
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }) }),
}));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }) }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({ onServer: mockServer.onServer }) }));
jest.mock('@/hooks/use-host-listing', () => ({
  topicsReadNotice: jest.requireActual('@/hooks/use-host-listing').topicsReadNotice,
  useHostListing: () => {
    const received = mockListing && { snapshot: require('@/topics/environment').parseEnvironment(mockListing), at: 0 };
    return { ...mockHold, topics: { ...mockHold.topics, received, last: received && { received, doubt: null } } };
  },
}));
jest.mock('@/tmux/attach-context', () => ({
  useAttachHolder: () => ({
    current: () => (mockAttachedHost === null ? null : { hostId: mockAttachedHost, movedIntoTopic: mockMovedIntoTopic }),
  }),
}));

let renderer: ReactTestRenderer;
const texts = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children).join('\n');
/** What a row reads: its label, or the title of a Topic row, which draws its own text. */
const rowLabel = (node: ReactTestInstance): string => node.props.label ?? node.findByType('Text' as never).props.children;
const button = (label: string) => renderer.root.findAllByType(Button).find((node) => rowLabel(node) === label) ?? noticeButton(renderer, label)!;
const labels = () => renderer.root.findAllByType(Button).map(rowLabel);
const checked = () => renderer.root.findAllByType(Button)
  .filter((node) => node.props.modifiers.some((each: { name: string; value: unknown }) =>
    each.name === 'accessibilityAddTraits' && (each.value as string[]).includes('isSelected')))
  .map(rowLabel);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockServer = fakeHostServer();
  mockServer.answer = () => ({ changed: { topic_id: 'ship', created: false, session: '$3', session_name: 'scratch/ship' } });
  mockAttachedHost = null;
  mockListing = snapshotPush({ topics: TOPICS, sessions: [{ id: '$3', name: 'scratch' }] });
  mockHold = { topics: { kind: 'listed' }, problem: null, retry: jest.fn(), retrying: false };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  jest.useRealTimers();
});

async function mount() {
  await act(async () => { renderer = create(<MoveToTopicScreen />); });
}

it('offers New Topic… and then the open Topics in Board order', async () => {
  await mount();
  expect(labels()).toEqual(['New Topic…', 'Ship', 'Dock']);
});

it('marks the Topic the Session is in, and a pick of it closes the sheet with no Host Write', async () => {
  mockListing = snapshotPush({ topics: TOPICS, sessions: [{ id: '$3', name: 'scratch/ship', topic: 'ship' }] });
  await mount();
  expect(labels()).toEqual(['New Topic…', 'Ship', 'Dock']);
  expect(checked()).toEqual(['Ship']);
  expect(renderer.root.findAllByType('Image' as never).map((node) => node.props.systemName)).toEqual(['checkmark']);
  await act(async () => { button('Ship').props.onPress(); });
  expect(mockServer.writes()).toEqual([]);
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('marks no Topic for a Session that is in none', async () => {
  await mount();
  expect(checked()).toEqual([]);
});

it('moves the Session into a picked Topic as one Host Write on the Session, then closes', async () => {
  await mount();
  await act(async () => { button('Ship').props.onPress(); });
  expect(mockServer.writes()).toEqual([
    { version: 2, command: { move: { to: { topic: { ref: { id: 'ship' } } } } }, target: { session: '$3' }, request: expect.any(String) },
  ]);
  await finishStatus();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('moves the Session into a new Topic with the title given, and asks for one first', async () => {
  await mount();
  await act(async () => { button('New Topic…').props.onPress(); });
  await act(async () => { toolbarButton(renderer, 'Create').props.onPress(); });
  expect(texts()).toContain('Give the Topic a title.');
  expect(mockServer.writes()).toEqual([]);

  renderer.root.findByType(TextField).props.text.value = ' Fix login ';
  await act(async () => { toolbarButton(renderer, 'Create').props.onPress(); });
  expect(mockServer.writes()).toEqual([
    { version: 2, command: { move: { to: { new_topic: { title: 'Fix login' } } } }, target: { session: '$3' }, request: expect.any(String) },
  ]);
  await finishStatus();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('tells an Attach on the Host which Topic the Session moved into, and none on another Host', async () => {
  mockAttachedHost = 'host';
  await mount();
  await act(async () => { button('Ship').props.onPress(); });
  expect(mockMovedIntoTopic).toHaveBeenCalledWith('$3', 'scratch', 'ship');

  await finishStatus();
  mockMovedIntoTopic.mockClear();
  mockAttachedHost = 'other';
  await act(async () => { button('Dock').props.onPress(); });
  expect(mockMovedIntoTopic).not.toHaveBeenCalled();
});

it("shows the Host's refusal, stays open, and a Retry is a new Request", async () => {
  mockServer.answer = () => { throw refused('The Topic is gone.', 'topic_unavailable'); };
  await mount();
  await act(async () => { button('Ship').props.onPress(); });
  await finishStatus();
  expect(texts()).toContain('The Topic is gone.');
  expect(mockBack).not.toHaveBeenCalled();

  mockServer.answer = () => ({ changed: { topic_id: 'ship' } });
  await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
  const [first, again] = mockServer.writes();
  expect(again!.command).toEqual(first!.command);
  expect(again!.request).not.toBe(first!.request);
  await finishStatus();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('checks a move the Host did not answer in the pushed Listing, and closes once the Session is in the Topic', async () => {
  mockServer.answer = () => { throw lost(); };
  await mount();
  await act(async () => { button('Dock').props.onPress(); });
  expect(toolbarSide(renderer, 'right').props.children).toBe('Saving…');
  const [first, again] = mockServer.writes();
  expect(again!.request).toBe(first!.request);

  mockServer.pushes.snapshot = snapshotPush({ topics: [{ id: 'dock', label: 'Dock' }], sessions: [{ id: '$3', name: 'scratch' }] });
  await automaticCheck();
  expect(texts()).toContain('scratch is not in the Topic on Dev Host. Retry sends the move again.');
  expect(mockBack).not.toHaveBeenCalled();

  mockServer.answer = () => { throw lost(); };
  await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
  mockServer.pushes.snapshot = snapshotPush({ topics: [{ id: 'dock', label: 'Dock' }], sessions: [{ id: '$3', name: 'scratch/dock', topic: 'dock' }] });
  await automaticCheck();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('sends the title as it is now when Retry follows a refused new Topic', async () => {
  mockServer.answer = () => { throw refused('A Topic has that title.', 'invalid_request'); };
  await mount();
  await act(async () => { button('New Topic…').props.onPress(); });
  renderer.root.findByType(TextField).props.text.value = 'Fix login';
  await act(async () => { toolbarButton(renderer, 'Create').props.onPress(); });
  await finishStatus();
  expect(texts()).toContain('A Topic has that title.');

  mockServer.answer = () => ({ changed: { topic_id: 'made' } });
  renderer.root.findByType(TextField).props.text.value = 'Fix logout';
  await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
  expect(mockServer.writes().at(-1)!.command).toEqual({ move: { to: { new_topic: { title: 'Fix logout' } } } });
  await finishStatus();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

describe('before the Host pushes its Listing', () => {
  beforeEach(() => { mockListing = null; });

  it('says that it reads the Topics', async () => {
    mockHold.topics = { kind: 'loading' };
      await mount();
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(texts()).toContain('Reading Topics…');
  });

  it('says why the Host could not be held, and holds it again on Try again', async () => {
    mockHold.topics = { kind: 'failed', error: 'Dev Host refused the key.' };
    await mount();
    expect(renderer.root.findAllByProps({ label: 'Try again' }).length).toBeGreaterThan(0);
    const retry = button('Try again').props.onPress;
    await act(async () => { retry(); retry(); });
    expect(mockHold.retry).toHaveBeenCalledTimes(1);

    mockHold = { ...mockHold, retrying: true };
    await act(async () => { renderer.update(<MoveToTopicScreen />); });
    expect(texts()).toContain('Trying again…');
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(texts()).toContain('Still trying…');
    expect(renderer.root.findAllByProps({ label: 'Try again' })).toHaveLength(0);
  });
});

it('renames the new Topic after a later edit without moving the Session twice', async () => {
  await mount();
  await act(async () => { button('New Topic…').props.onPress(); });
  const title = renderer.root.findByType(TextField).props.text;
  title.value = 'Ship';
  await act(async () => { toolbarButton(renderer, 'Create').props.onPress(); });
  title.value = 'Ship first';
  await finishStatus();
  expect(mockBack).not.toHaveBeenCalled();
  await act(async () => { toolbarButton(renderer, 'Save').props.onPress(); });
  await finishStatus();
  expect(mockServer.writes().map((w) => w.command)).toEqual([
    { move: { to: { new_topic: { title: 'Ship' } } } }, { rename: { title: 'Ship first' } },
  ]);
  expect(mockBack).toHaveBeenCalledTimes(1);
});
