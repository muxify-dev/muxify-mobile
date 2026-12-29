import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Button, TextField } from '@expo/ui/swift-ui';
import TopicFormScreen from '@/app/topic-form';
import { noticeButton } from '@/test-support/notice';
import { fakeHostServer, inDoubt, lost, refused, snapshotPush } from '@/test-support/fake-host-server';
import { automaticCheck, finishStatus } from '@/test-support/sheet';
import { toolbarButton, toolbarSide } from '@/test-support/toolbar';

const mockLoad = jest.fn();
const mockCreate = jest.fn();
let mockServer = fakeHostServer();
const mockReplace = jest.fn();
const mockRouter = { back: jest.fn(), replace: mockReplace };
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => ({
  ...require('@/test-support/toolbar').mockStack, useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ hostId: 'host' }),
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
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: mockLoad }) }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }) }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({ onServer: mockServer.onServer }) }));
let renderer: ReactTestRenderer;
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockLoad.mockResolvedValue({ hosts: [{ id: 'host', displayName: 'Dev Host' }] });
  mockServer = fakeHostServer();
  // The `ok` of each `environment` request, or the error it ends with.
  mockServer.answer = (payload) => mockCreate(payload);
  mockServer.pushes.snapshot = snapshotPush();
  mockCreate.mockResolvedValue({ changed: { created: true, topic_id: 'new' } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  jest.useRealTimers();
});

const save = () => toolbarSide(renderer, 'right');
const text = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children).join('\n');
const button = (label: string) => renderer.root.findAllByType(Button).find((node) => node.props.label === label) ?? noticeButton(renderer, label);
async function mount(title: string) {
  await act(async () => { renderer = create(<TopicFormScreen />); });
  renderer.root.findByType(TextField).props.text.value = title;
}

it('saves with the title alone, and sends no Tag', async () => {
  await mount('Fix login');
  expect(save().props.disabled).toBe(false);
  await act(async () => { save().props.onPress(); });
  expect(mockServer.writes()).toEqual([{ version: 2, command: { create: { title: 'Fix login' } }, request: expect.any(String) }]);
  await finishStatus();
  expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/topic-add-session' }));
});

it('sends one create for two taps, and shows it runs', async () => {
  let finish!: (value: unknown) => void;
  mockCreate.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  await mount('Fix login');
  await act(async () => { save().props.onPress(); save().props.onPress(); });
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(save().props.disabled).toBe(true);
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(toolbarSide(renderer, 'right').props.children).toBe('Saving…');
  await act(async () => { finish(Promise.reject(refused('The Config is locked.', 'store_busy'))); });
  await finishStatus();
  expect(text()).toContain('The Config is locked.');
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
  expect(mockCreate).toHaveBeenCalledTimes(2);
});

it('checks a create the Host did not answer, and never sends it again by itself', async () => {
  mockCreate.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
  await mount('Fix login');
  await act(async () => { save().props.onPress(); });
  expect(save().props.children).toBe('Saving…');
  expect(save().props.disabled).toBe(true);
  await act(async () => { save().props.onPress(); });
  expect(mockCreate).toHaveBeenCalledTimes(2);

  await automaticCheck();
  expect(text()).toContain('Fix login is not on Dev Host. Save creates it.');
  expect(save().props.disabled).toBe(false);

  mockCreate.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
  await act(async () => { save().props.onPress(); });
  mockServer.pushes.snapshot = snapshotPush({ topics: [{ id: 'made', label: 'Fix login' }] });
  await automaticCheck();
  expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ topicId: 'made' }) }));
  expect(mockCreate).toHaveBeenCalledTimes(4);
});

it('goes on to Add a Session with no error when only the answer of the first send is lost', async () => {
  mockCreate.mockRejectedValueOnce(lost());
  await mount('Fix login');
  await act(async () => { save().props.onPress(); });
  expect(mockCreate).toHaveBeenCalledTimes(2);
  const [first, second] = mockServer.writes();
  expect(second!.request).toBe(first!.request);
  expect(text()).not.toContain('Could not');
  await finishStatus();
  expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({
    pathname: '/topic-add-session', params: expect.objectContaining({ topicId: 'new' }),
  }));
});

describe('the Request id of a Save', () => {
  const sentId = (call: number) => mockServer.writes()[call]!.request;
  async function unanswered(title: string) {
    mockCreate.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
    await mount(title);
    await act(async () => { save().props.onPress(); });
    await automaticCheck();
  }

  it('stays the same for a Retry after a create that the Host did not answer', async () => {
    await unanswered('Fix login');
    await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
    expect(mockCreate).toHaveBeenCalledTimes(3);
    expect(sentId(1)).toBe(sentId(0));
    expect(sentId(2)).toBe(sentId(0));
  });

  it('is new when the title changes', async () => {
    await unanswered('Fix login');
    renderer.root.findByType(TextField).props.text.value = 'Fix logout';
    await act(async () => { save().props.onPress(); });
    expect(sentId(2)).not.toBe(sentId(0));
  });

  it('is new after the Host refuses, so the Host does not answer with the old refusal', async () => {
    mockCreate.mockRejectedValueOnce(refused('The Host refused the title.'));
    await mount('Fix login');
    await act(async () => { save().props.onPress(); });
    await finishStatus();
    await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
    expect(sentId(1)).not.toBe(sentId(0));
  });

  it('keeps the submitted title while the Host has the Request in doubt', async () => {
    mockCreate.mockRejectedValueOnce(inDoubt('The Request changed the records and did not finish.'));
    await mount('Fix login');
    await act(async () => { save().props.onPress(); });
    expect(save().props.children).toBe('Saving…');
    expect(text()).not.toContain('Could not');
    expect(renderer.root.findByType(TextField).props.text.value).toBe('Fix login');
    expect(save().props.disabled).toBe(true);
  });
});

it('renames the Topic it made when the user edited the title during creation', async () => {
  let finish!: (value: unknown) => void;
  mockCreate.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  await mount('First');
  await act(async () => { save().props.onPress(); });
  renderer.root.findByType(TextField).props.text.value = 'Second';
  await act(async () => { finish({ changed: { created: true, topic_id: 'made' } }); });
  await finishStatus();
  expect(mockReplace).not.toHaveBeenCalled();
  await act(async () => { save().props.onPress(); });
  await finishStatus();
  expect(mockServer.writes()).toEqual([
    expect.objectContaining({ command: { create: { title: 'First' } } }),
    expect.objectContaining({ command: { rename: { title: 'Second' } }, target: { topic: { id: 'made' } } }),
  ]);
  expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ topicId: 'made' }) }));
});
