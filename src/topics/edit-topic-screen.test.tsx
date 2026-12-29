import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Button, TextField } from '@expo/ui/swift-ui';

import TopicEditScreen from '@/app/topic-edit';
import { fakeHostServer, lost, refused, snapshotPush, topicPush } from '@/test-support/fake-host-server';
import { automaticCheck, finishStatus } from '@/test-support/sheet';
import { toolbarButton, toolbarSide } from '@/test-support/toolbar';


const mockLoad = jest.fn();
const mockChange = jest.fn();
let mockServer = fakeHostServer();
const mockBack = jest.fn();
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => ({
  ...require('@/test-support/toolbar').mockStack, useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => ({ hostId: 'host', topicId: 'topic',
    topic: require('./topic-edit').fieldsParam({ title: 'Fix login', note: null }) }),
}));
jest.mock('@expo/ui/swift-ui', () => {
  const React = require('react');
  return {
    Button: 'Button', Form: 'Form', Host: 'Host', HStack: 'HStack', ScrollView: 'ScrollView', ProgressView: 'ProgressView',
    Section: 'Section', Text: 'Text', TextField: 'TextField', Image: 'Image',
    useNativeState: (value: string) => React.useRef({ value }).current,
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: mockLoad }) }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }) }));
jest.mock('@/ssh/connect-host', () => ({ describeConnectionFailure: (value: Error) => value.message }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({
  onServer: mockServer.onServer,
}) }));

let renderer: ReactTestRenderer;
const save = () => toolbarSide(renderer, 'right');
const texts = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children).join('\n');
const fields = () => renderer.root.findAllByType(TextField);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockLoad.mockResolvedValue({ hosts: [{ id: 'host', displayName: 'Dev Host' }] });
  mockServer = fakeHostServer();
  mockServer.pushes.snapshot = snapshotPush();
  // The `ok` of each `environment` request, or the error it ends with.
  mockServer.answer = (payload) => mockChange((payload as { environment: unknown }).environment);
  mockChange.mockResolvedValue({ changed: { topic_id: 'topic' } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  jest.useRealTimers();
});

async function mount() {
  await act(async () => { renderer = create(<TopicEditScreen />); });
}

it("puts the Host's refusal under its field, with no row above the form", async () => {
  mockChange.mockRejectedValueOnce(refused('That title is taken.', 'topic_unavailable'));
  await mount();
  fields()[0].props.text.value = 'Taken';
  await act(async () => { save().props.onPress(); });
  expect(texts()).toContain('That title is taken.');
  expect(renderer.root.findAllByType(Button).some((node) => node.props.label === 'Retry')).toBe(false);
  expect(mockBack).not.toHaveBeenCalled();
});

it('checks an edit the Host did not answer, and closes when the Host has it', async () => {
  mockChange.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
  await mount();
  fields()[0].props.text.value = 'Fix the login';
  await act(async () => { save().props.onPress(); });
  expect(save().props.children).toBe('Saving…');
  expect(save().props.disabled).toBe(true);
  expect(fields()[0].props.modifiers).not.toContainEqual({ name: 'disabled', value: true });

  mockServer.pushes.topic = topicPush('topic', 'Fix login');
  await automaticCheck();
  expect(texts()).toContain('Some changes are not on Dev Host. Save sends them.');
  expect(save().props.disabled).toBe(false);

  mockChange.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
  await act(async () => { save().props.onPress(); });
  mockServer.pushes.topic = topicPush('topic', 'Fix the login');
  await automaticCheck();
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockChange).toHaveBeenCalledTimes(4);
  // Each Save is a new Request, sent two times when its answer is lost.
  const [first, again, second] = mockServer.writes();
  expect(first).toEqual({ version: 2, command: { rename: { title: 'Fix the login' } }, target: { topic: { id: 'topic' } }, request: expect.any(String) });
  expect(again!.request).toBe(first!.request);
  expect(second!.request).not.toBe(first!.request);
});

it('sends each changed field as its own write, and reads nothing after the Save', async () => {
  await mount();
  fields()[1].props.text.value = 'Bisect';
  await act(async () => { save().props.onPress(); });
  expect(mockServer.writes().map((write) => write.command)).toEqual([{ note: { text: 'Bisect' } }]);
  expect(mockServer.requests).toHaveLength(1);
  await finishStatus();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('sends no Tag write: a Mobile edit leaves the Tags the Host holds as they are', async () => {
  await mount();
  fields()[0].props.text.value = 'Fix the login';
  fields()[1].props.text.value = 'Bisect';
  await act(async () => { save().props.onPress(); });
  expect(mockServer.writes().map((write) => write.command)).toEqual([{ rename: { title: 'Fix the login' } }, { note: { text: 'Bisect' } }]);
});

it('keeps a newer Note and saves only that Note on the next tap', async () => {
  let finish!: (value: unknown) => void;
  mockChange.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await mount();
  fields()[0].props.text.value = 'Billing API';
  fields()[1].props.text.value = 'Ship before Friday';
  await act(async () => { save().props.onPress(); });
  expect(toolbarButton(renderer, 'Saving…').props.disabled).toBe(true);
  for (const field of fields()) expect(field.props.modifiers).not.toContainEqual({ name: 'disabled', value: true });
  fields()[1].props.text.value = 'Ship before Thursday';
  await act(async () => { finish({ changed: { topic_id: 'topic' } }); });
  await finishStatus();
  expect(mockBack).not.toHaveBeenCalled();
  expect(fields()[1].props.text.value).toBe('Ship before Thursday');
  await act(async () => { save().props.onPress(); });
  await finishStatus();
  expect(mockServer.writes().map((w) => w.command)).toEqual([
    { rename: { title: 'Billing API' } }, { note: { text: 'Ship before Friday' } }, { note: { text: 'Ship before Thursday' } },
  ]);
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('checks once automatically, then checks the sent title on tap while keeping newer text', async () => {
  mockChange.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
  await mount();
  const reads = jest.spyOn(mockServer.server, 'subscribe');
  fields()[0].props.text.value = 'Billing API';
  await act(async () => { save().props.onPress(); });
  await act(async () => { jest.advanceTimersByTime(999); });
  expect(save().props.children).toBe('Saving…');
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(save().props.children).toBe('Checking…');
  await finishStatus();
  expect(save().props.children).toBe('Check');
  fields()[0].props.text.value = 'Billing UI';
  mockServer.pushes.topic = topicPush('topic', 'Billing API');
  await act(async () => { save().props.onPress(); save().props.onPress(); });
  expect(save().props.children).toBe('Checking…');
  await finishStatus();
  expect(mockBack).not.toHaveBeenCalled();
  expect(save().props.children).toBe('Save');
  expect(mockServer.writes()).toHaveLength(2);
  expect(reads).toHaveBeenCalledTimes(2);
  expect(fields()[0].props.text.value).toBe('Billing UI');
});
