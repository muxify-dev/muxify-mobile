import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Button, TextField } from '@expo/ui/swift-ui';
import { noticeButton } from '@/test-support/notice';
import { fakeHostServer, lost, refused, sessionPathChoicesJson, snapshotPush, topicPush } from '@/test-support/fake-host-server';
import { automaticCheck, finishStatus } from '@/test-support/sheet';
import { toolbarButton, toolbarSide } from '@/test-support/toolbar';

import TopicAddSessionScreen from '@/app/topic-add-session';

const mockLoad = jest.fn();
const mockRead = jest.fn();
const mockPaths = jest.fn();
let mockServer = fakeHostServer();
const mockAdd = jest.fn();
const mockOpen = jest.fn();
const mockBack = jest.fn();
const mockDismiss = jest.fn();
let mockCreated: string | undefined;
let mockSeed: string | undefined;
let mockNewWindow: string | undefined;
const mockRouter = { back: mockBack, dismissTo: mockDismiss };
const mockHolder = { current: () => null };

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => ({
  ...require('@/test-support/toolbar').mockStack,
  useFocusEffect: (run: () => void) => require('react').useEffect(run, [run]),
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ hostId: 'host', topicId: 'topic', seed: mockSeed, created: mockCreated, newWindow: mockNewWindow }),
}));
jest.mock('@expo/ui/swift-ui', () => {
  const React = require('react');
  const through = ({ children }: { children?: React.ReactNode }) => children;
  return {
    ContextMenu: Object.assign(through, { Items: through, Trigger: through }),
    Button: 'Button', Form: 'Form', Host: 'Host', HStack: 'HStack', Image: 'Image', LabeledContent: 'LabeledContent', ProgressView: 'ProgressView', Section: ({ header, children }: { header?: React.ReactNode; children: React.ReactNode }) => jest.requireActual('react').createElement('Section', null, header, children), Spacer: 'Spacer', Text: 'Text', TextField: 'TextField', VStack: 'VStack',
    useNativeState: (value: string) => React.useRef({ value }).current,
  };
});
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => ({ load: mockLoad }) }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }) }));
jest.mock('@/tmux/attach-context', () => ({ useAttachHolder: () => mockHolder, useOpenSession: () => mockOpen }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({ read: mockRead, onServer: mockServer.onServer }) }));
jest.mock('@/ssh/connect-host', () => ({ describeConnectionFailure: (value: Error) => value.message }));

/** The `ok` of `session_paths { topic }`: the Topic's folder choices, as the Host Server gives them. */
const listed = sessionPathChoicesJson({ id: 'topic', label: 'Fix login' }, [
  { kind: 'session_path', name: 'project', label: 'Project', directory: ' /exact folder/ ', worktree: null, inThisTopic: true, alsoIn: [] },
]);
let renderer: ReactTestRenderer;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockCreated = undefined;
  mockSeed = undefined;
  mockNewWindow = undefined;
  mockLoad.mockResolvedValue({ hosts: [{ id: 'host', displayName: 'Host' }] });
  mockPaths.mockResolvedValue(listed);
  mockRead.mockImplementation((_host, read) => read({ exec: home }));
  mockServer = fakeHostServer();
  mockServer.on.session_paths = mockPaths;
  // The `ok` of each `add_session`, or the error it ends with.
  mockServer.answer = (payload) => mockAdd((payload as { environment: { command: { add_session: unknown } } }).environment.command.add_session);
  mockServer.pushes.snapshot = snapshotPush();
  mockAdd.mockResolvedValue(added('new-session'));
  mockOpen.mockRejectedValue(new Error('Attach failed'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => { renderer?.unmount(); });
  jest.useRealTimers();
});

/** An exec on the Host whose shell has /Users/me as its home. */
const home = async (command: string) => ({ stdout: command.includes('$HOME') ? '/Users/me' : '', stderr: '', exitCode: 0 });
const added = (session: string) => ({ changed: { session_name: session } });

async function mount() { await act(async () => { renderer = create(<TopicAddSessionScreen />); }); }
function row() { return renderer.root.findAllByType(Button).find((button) => button.props.label === undefined)!; }
const right = () => toolbarSide(renderer, 'right');
const left = () => toolbarSide(renderer, 'left');
const sheetGesture = () => renderer.root.find((node) => node.props.options?.title === 'Add a Session').props.options.gestureEnabled;
async function submit() { await act(async () => { right().props.onPress(); }); }
async function type(value: string) {
  await act(async () => {
    const field = renderer.root.findByType(TextField);
    field.props.text.value = value;
    field.props.onTextChange(value);
  });
}

it('asks the Host Server for the folder choices of the Topic, and lists them', async () => {
  await mount();

  expect(mockServer.requests).toEqual([{ session_paths: { topic: 'topic' } }]);
  expect(row().props.modifiers).toContainEqual({ name: 'accessibilityLabel', value: 'Select folder  /exact folder/ ' });
});

it('names the Host at the top while Home shows another Host too', async () => {
  await mount();
  expect(renderer.root.findAllByType('LabeledContent' as never)).toEqual([]);
  await act(async () => { renderer.unmount(); });

  mockLoad.mockResolvedValue({ hosts: [{ id: 'host', displayName: 'M5' }, { id: 'other', displayName: 'Hetzner' }] });
  await mount();
  expect(renderer.root.findAllByType('LabeledContent' as never).map((line) => [line.props.label, line.findByType('Text' as never).props.children]))
    .toEqual([['Host', 'M5']]);
});

it('selects without a write, then creates once and reuses the Session after Attach fails', async () => {
  let finish!: (value: unknown) => void;
  mockAdd.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await mount();
  const pick = row().props.onPress;
  expect(row().props.modifiers).not.toContainEqual({ name: 'accessibilityAddTraits', value: ['isSelected'] });
  await act(async () => { pick(); pick(); });
  expect(mockAdd).not.toHaveBeenCalled();
  // The picked folder has a trailing checkmark and the selected trait, as an iOS list marks its choice.
  expect(row().props.modifiers).toContainEqual({ name: 'accessibilityAddTraits', value: ['isSelected'] });
  expect(row().findAllByType('Image' as never).map((image) => image.props.systemName)).toEqual(['checkmark']);
  const createSession = right().props.onPress;
  await act(async () => { createSession(); createSession(); });
  expect(mockAdd).toHaveBeenCalledTimes(1);
  expect(mockAdd.mock.calls[0][0].directory).toBe(' /exact folder/ ');
  // The sheet can always be left: the write goes on in its Lane (D2 B).
  expect(sheetGesture()).not.toBe(false);
  await act(async () => { finish(added('new-session')); });
  await act(async () => { pick(); });
  expect(mockAdd).toHaveBeenCalledTimes(1);
  await finishStatus();
  expect(right().props.children).toBe('Retry Attach');
  mockOpen.mockResolvedValue(undefined);
  const retry = right().props.onPress;
  await act(async () => { retry(); retry(); });
  expect(mockOpen).toHaveBeenCalledTimes(2);
  expect(mockOpen.mock.calls[1][0].destination.sessionName).toBe('new-session');
  expect(mockOpen.mock.calls[1][0].keyboard).toBe('up');
  expect(mockAdd).toHaveBeenCalledTimes(1);
  await finishStatus();
  expect(mockDismiss).toHaveBeenCalledWith('/terminal');
});

it('allows a deliberate new folder attempt after a refused write', async () => {
  mockAdd.mockRejectedValueOnce(refused('no directory', 'session_path_unavailable'));
  await mount();
  await act(async () => { row().props.onPress(); });
  await submit();
  await finishStatus();
  await act(async () => { row().props.onPress(); });
  await submit();
  expect(mockAdd).toHaveBeenCalledTimes(2);
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

it('keeps typed entry last and available after a read failure', async () => {
  mockPaths.mockRejectedValue(refused('read failed', 'config_invalid'));
  await mount();
  await type('  ~/folder with spaces  ');
  const buttons = renderer.root.findAllByType(Button);
  expect(buttons.map((button) => button.props.label)).toEqual(['Try again', 'Use ~/folder with spaces']);
  await act(async () => { buttons[1].props.onPress(); });
  expect(mockAdd).not.toHaveBeenCalled();
  await submit();
  // The Host Server takes only absolute folders, so ~ is the Host's home.
  expect(mockAdd.mock.calls[0][0].directory).toBe('/Users/me/folder with spaces');
});

it('ignores a late read after a successful write', async () => {
  let finish!: (value: unknown) => void;
  mockPaths.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await mount();
  await type('/typed');
  await act(async () => { renderer.root.findByType(Button).props.onPress(); });
  await submit();
  await act(async () => { finish(listed); });
  await finishStatus();
  expect(right().props.children).toBe('Retry Attach');
  expect(renderer.root.findByType(TextField).props.placeholder).toBe('Search folders or type a path');
  expect(mockAdd).toHaveBeenCalledTimes(1);
});

it('preserves typed text when the folder choices arrive', async () => {
  let finish!: (value: unknown) => void;
  mockPaths.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await mount();
  await type('~/typed');
  await act(async () => { finish(listed); });
  expect(renderer.root.findByType(TextField).props.text.value).toBe('~/typed');
  expect(right().props.children).toBe('Create and open');
});

it('does not act on a row callback after Cancel', async () => {
  await mount();
  const pick = row().props.onPress;
  await act(async () => { left().props.onPress(); pick(); });
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockAdd).not.toHaveBeenCalled();
});

it('ignores a read after the sheet unmounts', async () => {
  let finish!: (value: unknown) => void;
  mockPaths.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await mount();
  await act(async () => { renderer.unmount(); finish(listed); });
  expect(mockAdd).not.toHaveBeenCalled();
  expect(mockOpen).not.toHaveBeenCalled();
});

it('ignores a read after Cancel before the sheet unmounts', async () => {
  let finish!: (value: unknown) => void;
  mockPaths.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await mount();
  await act(async () => { left().props.onPress(); });
  await act(async () => { finish(listed); });
  expect(renderer.root.findByType(TextField).props.placeholder).toBe('Search folders or type a path');
  expect(right().props.disabled).toBe(true);
});

it('offers Add later only after New Topic has saved', async () => {
  mockCreated = '1';
  await mount();
  expect(left().props.children).toBe('Add later');
  await act(async () => { left().props.onPress(); });
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockAdd).not.toHaveBeenCalled();
});

it('checks a write the Host did not answer, and opens the new Session of the Topic', async () => {
  mockServer.pushes.topic = topicPush('topic', 'Fix login', [{ id: '$1', name: 'fix-login' }]);
  mockAdd.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
  mockOpen.mockResolvedValue(undefined);
  await mount();
  await act(async () => { row().props.onPress(); });
  await submit();
  expect(right().props.disabled).toBe(true);
  await automaticCheck();
  expect(mockAdd).toHaveBeenCalledTimes(2);
  expect(mockOpen.mock.calls[0][0].destination.sessionName).toBe('fix-login');
  expect(mockDismiss).toHaveBeenCalledWith('/terminal');
});

describe('the Session name and the Request id', () => {
  const sessions = (...names: string[]) =>
    snapshotPush({ sessions: names.map((name, index) => ({ id: `$${index + 1}`, name, topic: 'topic' })) });
  beforeEach(() => {
    mockServer.pushes.topic = topicPush('topic', 'Fix login');
  });
  const button = (label: string) => renderer.root.findAllByType(Button).find((node) => node.props.label === label) ?? noticeButton(renderer, label)!;

  it('sends a Session name that the Topic does not have, as the pushed Listing has its Sessions', async () => {
    mockServer.pushes.snapshot = sessions('project/fix-login');
    await mount();
    await act(async () => { row().props.onPress(); });
    await submit();

    expect(mockServer.writes()).toEqual([{
      version: 2,
      command: { add_session: { directory: ' /exact folder/ ', working_copy: { directory: {} }, name: 'project', chosen_name: 'project+2' } },
      target: { topic: { id: 'topic' } },
      request: expect.any(String),
    }]);
  });

  it('sends the same Request and the same name on a Retry after no answer', async () => {
    mockAdd.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
    await mount();
    await act(async () => { row().props.onPress(); });
    await submit();
    mockServer.pushes.snapshot = sessions('project/fix-login');
    await automaticCheck();
    await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });

    const [first, second, retry] = mockServer.writes();
    expect(mockServer.writes()).toHaveLength(3);
    expect(second).toEqual(first);
    expect(retry).toEqual(first);
    expect(first!.command).toMatchObject({ add_session: { chosen_name: 'project' } });
  });
});

it('shows that it reads the folders, and that Try again runs, until the Host answers', async () => {
  const texts = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children);
  let fail!: (error: unknown) => void;
  mockPaths.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await mount();
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(texts()).toContain('Reading folders…');

  await act(async () => { fail(refused('read failed', 'config_invalid')); });
  expect(renderer.root.findByProps({ label: 'Try again' }).props.modifiers).toContainEqual({ name: 'accessibilityLabel', value: 'read failed · Try again' });

  let answer!: (value: unknown) => void;
  mockPaths.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  const retry = renderer.root.findByProps({ label: 'Try again' }).props.onPress;
  const before = mockPaths.mock.calls.length;
  await act(async () => { retry(); retry(); });
  expect(mockPaths).toHaveBeenCalledTimes(before + 1);
  expect(texts()).toContain('Searching…');

  await act(async () => { answer(listed); });
  await act(async () => { jest.advanceTimersByTime(999); });
  expect(texts()).toContain('Searching…');
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(texts()).not.toContain('Searching…');
  expect(texts()).not.toContain('read failed');
  expect(row().props.modifiers).toContainEqual({ name: 'accessibilityLabel', value: 'Select folder  /exact folder/ ' });
});

it('cancels the folder read on the Host when the sheet closes before the answer', async () => {
  mockPaths.mockImplementationOnce(() => new Promise(() => {}));
  await mount();
  await act(async () => { renderer.unmount(); });
  expect(mockServer.cancelled).toEqual([{ session_paths: { topic: 'topic' } }]);
});

describe('New Window in…', () => {
  /** An Attach that shows `windows`, and records the Window it was told to select. */
  function attachShowing(windows: { id: string; index: number; active: boolean }[]) {
    return { state: () => ({ topology: { windows } }), subscribe: () => () => {}, refreshTopology: jest.fn(), selectWindow: jest.fn(async () => 'now' as const) };
  }
  async function openWindow(answer: unknown, attach: ReturnType<typeof attachShowing>) {
    mockNewWindow = '1';
    mockServer.answer = () => answer;
    mockOpen.mockResolvedValue(attach);
    await mount();
    await act(async () => { row().props.onPress(); });
  }

  async function lostWindow() {
    mockNewWindow = '1';
    const old = { id: '@1', index: 0, name: 'shell', mark: null };
    const session = { id: '$1', name: 'project/fix', directory: ' /exact folder/ ', windows: [old] };
    const topic = { id: 'topic', label: 'Fix login', note: null, state: 'live', sessions: [session] };
    mockSeed = JSON.stringify(topic);
    mockServer.answer = () => { throw lost(); };
    await mount();
    await act(async () => { row().props.onPress(); });
    expect(mockServer.writes()).toHaveLength(2);
    return { topic, session, old };
  }

  it('checks the Topic for a new Window in the chosen folder without a third write', async () => {
    const { topic, session, old } = await lostWindow();
    const attach = attachShowing([{ id: '@1', index: 0, active: true }, { id: '@7', index: 3, active: false }]);
    mockOpen.mockResolvedValue(attach);
    mockServer.pushes.topic = { topic: { ...topic, sessions: [
      { id: '$2', name: 'other/fix', directory: '/other', windows: [{ ...old, id: '@6' }] },
      { ...session, windows: [old, { ...old, id: '@7', index: 3 }] },
    ] } };
    await automaticCheck();

    expect(mockServer.writes()).toHaveLength(2);
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ destination: expect.objectContaining({ sessionName: 'project/fix' }) }));
    expect(attach.selectWindow).toHaveBeenCalledWith('@7');
    expect(mockDismiss).toHaveBeenCalledWith('/terminal');
  });

  it('keeps the sheet when no Window appeared and retries the same folder and Request only on Retry', async () => {
    const { topic } = await lostWindow();
    mockServer.pushes.topic = { topic };
    await automaticCheck();
    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(mockServer.writes()).toHaveLength(2);

    mockServer.answer = () => ({ changed: { session_name: 'project/fix' } });
    await act(async () => { toolbarButton(renderer, 'Try again').props.onPress(); });
    const writes = mockServer.writes();
    expect(writes).toHaveLength(3);
    expect(writes[2]).toEqual(writes[0]);
  });

  const project = { kind: 'session_path' as const, name: 'api', label: 'API', directory: '/work/api', worktree: null, inThisTopic: false, alsoIn: [] };
  const checkout = { ...project, kind: 'worktree' as const, directory: '/work/api/fix', worktree: { path: '/work/api/fix', branch: 'fix' } };
  const empty = { id: 'topic', label: 'Fix login', note: null, state: 'empty', sessions: [] };

  async function lostPick(seed: string | undefined) {
    mockNewWindow = '1';
    mockSeed = seed;
    mockPaths.mockResolvedValue(sessionPathChoicesJson(empty, [project, checkout]));
    mockServer.answer = () => { throw lost(); };
    mockOpen.mockResolvedValue(attachShowing([{ id: '@7', index: 0, active: true }]));
    await mount();
  }

  it.each([
    ['/work/api/fix//src/./tests/../', '/work/api/fix'],
    ['/work/api/fixes/', '/work/api'],
    ['/work/api2/', '/work/api2'],
  ])('checks %s in the closest Session Path or Worktree', async (path, directory) => {
    await lostPick(JSON.stringify(empty));
    await type(path);
    await submit();
    mockServer.pushes.topic = { topic: { ...empty, state: 'live', sessions: [
      { id: '$1', name: 'chosen', directory, windows: [{ id: '@7', index: 0, name: 'shell', mark: null }] },
    ] } };
    await automaticCheck();
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ destination: expect.objectContaining({ sessionName: 'chosen' }) }));
    expect(mockServer.writes()).toHaveLength(2);
  });

  it('checks the first row when two taps arrive before the rows disable', async () => {
    await lostPick(JSON.stringify(empty));
    const rows = renderer.root.findAllByType(Button).filter((button) => button.props.label === undefined);
    await act(async () => { rows[0].props.onPress(); rows[1].props.onPress(); });
    mockServer.pushes.topic = { topic: { ...empty, state: 'live', sessions: [
      { id: '$1', name: 'chosen', directory: checkout.directory, windows: [{ id: '@7', index: 0, name: 'shell', mark: null }] },
    ] } };
    await automaticCheck();
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockServer.writes()).toHaveLength(2);
  });

  it.each([
    ['one unrelated Session', JSON.stringify(empty), [{ id: '$1', name: 'other' }]],
    ['no earlier list', undefined, [{ id: '$1', name: 'other' }]],
    ['two new Sessions', JSON.stringify(empty), [{ id: '$1', name: 'other' }, { id: '$2', name: 'second' }]],
  ] as const)('does not guess which Session New Worktree made with %s', async (_, seed, sessions) => {
    await lostPick(seed);
    const add = renderer.root.findAllByType(Button).find((button) => button.props.label === 'New Worktree…')!;
    await act(async () => { add.props.onPress(); });
    mockServer.pushes.topic = topicPush('topic', 'Fix login', [...sessions]);
    await automaticCheck();
    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(mockServer.writes()).toHaveLength(2);
    expect(right().props.children).toBe('Check');
  });

  it.each([
    ['api+2', true],
    ['other', false],
  ] as const)('checks the Worktree of the requested Session Path when the new Session has base name %s', async (base, matches) => {
    await lostPick(JSON.stringify(empty));
    const add = renderer.root.findAllByType(Button).find((button) => button.props.label === 'New Worktree…')!;
    await act(async () => { add.props.onPress(); });
    const directory = '/worktrees/fix-login';
    mockServer.pushes.topic = { topic: { ...empty, state: 'live', sessions: [
      { id: '$1', name: base + '/fix-login', base_name: base, directory, windows: [],
        worktree: { path: directory, branch: 'fix-login', base: '6f72982d49f6af9bd1c5bf4b5eb8a925d6652072' } },
    ] } };
    await automaticCheck();
    expect(mockOpen).toHaveBeenCalledTimes(matches ? 1 : 0);
    expect(mockDismiss).toHaveBeenCalledTimes(matches ? 1 : 0);
    expect(mockServer.writes()).toHaveLength(2);
    if (!matches) expect(right().props.children).toBe('Check');
  });

  it('goes to the new Window of the Session the Topic already shows', async () => {
    const attach = attachShowing([{ id: '@1', index: 0, active: true }, { id: '@7', index: 3, active: false }]);
    await openWindow({ changed: { session_name: 'api/fix', window: '@7', pane: '%9' } }, attach);

    expect(mockOpen.mock.calls[0][0].destination.sessionName).toBe('api/fix');
    expect(attach.selectWindow).toHaveBeenCalledWith('@7');
    await finishStatus();
    expect(mockDismiss).toHaveBeenCalledWith('/terminal');
  });

  it('goes to the Window of a Session that the Host added for the folder', async () => {
    const attach = attachShowing([{ id: '@7', index: 0, active: true }]);
    await openWindow({ changed: { session: '$5', session_name: 'web/fix', window: '@7' } }, attach);

    expect(mockOpen.mock.calls[0][0].destination.sessionName).toBe('web/fix');
    expect(attach.selectWindow).not.toHaveBeenCalled();
    await finishStatus();
    expect(mockDismiss).toHaveBeenCalledWith('/terminal');
  });

  it('shows the Session when an older Host names no Window', async () => {
    const attach = attachShowing([{ id: '@1', index: 0, active: true }]);
    await openWindow({ changed: { session_name: 'api/fix' } }, attach);

    expect(mockOpen.mock.calls[0][0].destination.sessionName).toBe('api/fix');
    expect(attach.selectWindow).not.toHaveBeenCalled();
    await finishStatus();
    expect(mockDismiss).toHaveBeenCalledWith('/terminal');
  });

  it('keeps the sheet open, with the Host’s reason, when the Host opens no Window', async () => {
    mockNewWindow = '1';
    mockServer.answer = () => { throw refused('no directory', 'session_path_unavailable'); };
    await mount();
    await act(async () => { row().props.onPress(); });

    expect(mockOpen).not.toHaveBeenCalled();
    expect(mockDismiss).not.toHaveBeenCalled();
  });
});

it('keeps a changed search on screen and opens the Session already made on the next tap', async () => {
  let finish!: (value: unknown) => void;
  mockAdd.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  mockOpen.mockResolvedValue(undefined);
  await mount();
  await type('/work/api');
  await submit();
  expect(renderer.root.findByType(TextField).props.modifiers).not.toContainEqual({ name: 'disabled', value: true });
  await type('/work/web');
  await act(async () => { finish(added('api/fix')); });
  await finishStatus();
  expect(mockDismiss).not.toHaveBeenCalled();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(right().props.children).toBe('Open Session');
  await submit();
  await finishStatus();
  expect(mockAdd).toHaveBeenCalledTimes(1);
  expect(mockOpen.mock.calls[0][0].destination.sessionName).toBe('api/fix');
});
