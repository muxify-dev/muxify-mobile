import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TextField } from '@expo/ui/swift-ui';

import SessionFormScreen from '@/app/session-form';
import { ExecDeadlineError } from '@/ssh/host-connections';
import { automaticCheck, finishStatus } from '@/test-support/sheet';
import { toolbarButton, toolbarSide } from '@/test-support/toolbar';
import { TmuxError } from '@/tmux/tmux-error';

const mockLoad = jest.fn();
const mockRenameSession = jest.fn();
const mockCreateSession = jest.fn();
const mockListSessions = jest.fn();
const mockOpen = jest.fn();
const mockDismiss = jest.fn();
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => ({
  ...require('@/test-support/toolbar').mockStack, useRouter: () => ({ back: jest.fn(), dismissTo: mockDismiss }),
  useLocalSearchParams: () => ({ hostId: 'host' }),
}));
jest.mock('@expo/ui/swift-ui', () => {
  const React = require('react');
  return {
    Button: 'Button', Form: 'Form', Host: 'Host', HStack: 'HStack', ProgressView: 'ProgressView',
    Section: 'Section', Text: 'Text', TextField: 'TextField',
    useNativeState: (value: string) => React.useRef({ value }).current,
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: mockLoad }) }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }) }));
jest.mock('@/tmux/attach-context', () => ({ useOpenSession: () => mockOpen }));
jest.mock('@/tmux/exec-runner', () => ({ execCommandRunner: () => ({}) }));
jest.mock('@/tmux/tmux-client', () => ({ TmuxClient: class {
  renameSession = mockRenameSession;
  createSession = mockCreateSession;
  listSessions = mockListSessions;
} }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({
  read: (_host: unknown, work: Function) => work({ exec: jest.fn() }),
  write: (_host: unknown, work: Function) => work({ exec: jest.fn() }),
}) }));

let renderer: ReactTestRenderer;
const create_ = () => toolbarSide(renderer, 'right');
const texts = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children).join('\n');

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockLoad.mockResolvedValue({ hosts: [{ id: 'host', displayName: 'Dev Host' }] });
  mockOpen.mockResolvedValue(undefined);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); jest.useRealTimers(); });

async function mount(name: string) {
  await act(async () => { renderer = create(<SessionFormScreen />); });
  renderer.root.findByType(TextField).props.text.value = name;
}

it("puts tmux's refusal of the name under the name, and lets the user send again", async () => {
  mockCreateSession.mockRejectedValueOnce(new TmuxError('duplicate session: notes'));
  await mount('notes');
  await act(async () => { create_().props.onPress(); });
  expect(texts()).toContain('A Session with that name is already running on this Host.');
  await finishStatus();
  expect(create_().props.disabled).toBe(false);
  expect(mockOpen).not.toHaveBeenCalled();
});

it('checks a create the Host did not answer, then attaches to the Session it finds', async () => {
  mockCreateSession.mockRejectedValueOnce(new ExecDeadlineError());
  await mount('notes');
  await act(async () => { create_().props.onPress(); });
  expect(toolbarSide(renderer, 'right').props.children).toBe('Saving…');
  expect(create_().props.disabled).toBe(true);
  mockListSessions.mockResolvedValueOnce([{ name: 'notes', windowCount: 1 }]);
  await automaticCheck();
  expect(mockCreateSession).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith({ hostId: 'host', destination: { sessionName: 'notes', topic: null }, keyboard: 'up' });
  expect(mockDismiss).toHaveBeenCalledWith('/terminal');
});

it('keeps a name typed while creating and renames the same Session before Attach', async () => {
  let finish!: () => void;
  mockCreateSession.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  await mount('notes');
  await act(async () => { create_().props.onPress(); });
  renderer.root.findByType(TextField).props.text.value = 'todo';
  await act(async () => { finish(); });
  await finishStatus();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(create_().props.children).toBe('Save');
  await act(async () => { create_().props.onPress(); });
  await finishStatus();
  expect(mockCreateSession).toHaveBeenCalledTimes(1);
  expect(mockRenameSession).toHaveBeenCalledWith('notes', 'todo');
  expect(mockOpen.mock.calls[0][0].destination.sessionName).toBe('todo');
});
