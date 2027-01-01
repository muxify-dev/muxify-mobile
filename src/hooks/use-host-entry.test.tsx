import React from 'react';
import { ActionSheetIOS, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CHROME } from '@/constants/app-theme';
import { NoticeLayer } from '@/components/notice-layer';
import { noticeButton, noticeTexts } from '@/test-support/notice';
import { sendCardOrder } from '@/topics/act-on-card';
import type { Host, Records } from '@/storage/records';
import { AttachProvider, useAttachHolder } from '@/tmux/attach-context';
import { sessionSwitch } from '@/tmux/session-switch';
import type { AttachHolder } from '@/tmux/attach-holder';
import type { BoardSessionRow } from '@/domain/host-screen';
import type { BoardSessionId, TopicId, SessionId } from '@/topics/environment';
import type { TopicDetail, TopicRead } from '@/topics/topic-detail';

import { TOPIC_GONE } from '@/topics/topic-detail';
import { useHostEntry, useReopenHere } from './use-host-entry';

// The keyboard is the native module's, and nothing here moves it.
const mockPalette = CHROME;

jest.mock('@/hooks/use-keyboard', () => ({ subscribeKeyboard: () => () => {} }));

const mockPush = jest.fn();
const mockEntered = jest.fn();
const mockOpenAttach = jest.fn();
const mockLoad = jest.fn();
const mockReadTopic = jest.fn();
const mockPlaceFor = jest.fn();
const mockWakeBoardSession = jest.fn();
const mockMarkTopicRead = jest.fn();
let mockBlur: (() => void) | undefined;

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => (() => void) | undefined) => {
    const React = require('react');
    React.useEffect(() => {
      mockBlur = effect();
      return mockBlur;
    }, [effect]);
  },
}));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ load: mockLoad, recentSessionsFor: async () => [], placeFor: (...args: unknown[]) => mockPlaceFor(...args), forgetLastPlace: async () => {} }),
}));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({ palette: mockPalette, appearance: 'dark', settings: { zoomMultipaneWindows: true }, terminal: { foreground: '#e6e6e6', background: '#11131a' } }) }));
jest.mock('@/tmux/attach', () => ({ openAttach: (...args: unknown[]) => mockOpenAttach(...args) }));
let mockNewest: unknown = null;
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({
  openConnection: jest.fn(),
  lifecycleChanged: jest.fn(),
  listing: () => (mockNewest === null ? null : { received: { snapshot: mockNewest, at: 0 } }),
}) }));
jest.mock('@/topics/read-topic', () => ({ readTopic: (...args: unknown[]) => mockReadTopic(...args) }));
jest.mock('@/topics/act-on-card', () => ({ sendCardOrder: jest.fn() }));
jest.mock('@/topics/unread-on-visit', () => ({
  markTopicRead: (...args: unknown[]) => mockMarkTopicRead(...args),
  markPanesRead: () => {},
}));
jest.mock('@/topics/host-writes', () => ({ wakeBoardSession: (...args: unknown[]) => mockWakeBoardSession(...args) }));

const host: Host = { id: 'host', displayName: 'Host', address: 'host', port: 22, identityId: 'key' };
const records: Records = { hosts: [host], identities: [], fingerprints: [], recentSessions: [], lastPlace: null, lastOpened: null, places: [], phoneTabs: [], pageTitles: [], listings: [] };
const topic: TopicDetail = {
  id: 'topic' as TopicId, label: 'Topic', state: 'live', note: null,
  agentPanes: [],
  sessions: [{ id: '$1' as SessionId, name: 'work', windows: [] }],
};
let actions: ReturnType<typeof useHostEntry>;
let renderer: ReactTestRenderer;
let holder: AttachHolder;

function Screen({ fromAttach = false }: { fromAttach?: boolean }) {
  holder = useAttachHolder();
  actions = useHostEntry(host.id, mockEntered, fromAttach);
  return <NoticeLayer notices={actions.notices}><Text>Screen</Text></NoticeLayer>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockBlur = undefined;
  mockNewest = null;
  mockLoad.mockResolvedValue(records);
  mockPlaceFor.mockResolvedValue(null);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => { renderer?.unmount(); });
  jest.restoreAllMocks();
});

async function mount(fromAttach = false) {
  await act(async () => { renderer = create(<AttachProvider><Screen fromAttach={fromAttach} /></AttachProvider>); });
}

it('lets a Session on another Host replace a slow Topic read', async () => {
  let other!: ReturnType<typeof useHostEntry>;
  function Rows() {
    const first = useHostEntry(host.id, mockEntered);
    const second = useHostEntry('other', mockEntered);
    React.useEffect(() => { actions = first; other = second; });
    return null;
  }
  let answer!: (value: TopicRead) => void;
  mockReadTopic.mockImplementationOnce(() => new Promise<TopicRead>((resolve) => { answer = resolve; }));
  mockLoad.mockResolvedValue({ ...records, hosts: [host, { ...host, id: 'other' }] });
  mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'next', topic: null }) });
  await act(async () => { renderer = create(<AttachProvider><Rows /></AttachProvider>); });
  await act(async () => { actions.openTopic({ ...topic, sessions: [] }); });
  expect(actions.busyCard).toBe(topic.id);
  await act(async () => { other.openSession('next'); });
  expect(actions.busy).toBe(false);
  await act(async () => { answer({ kind: 'shown', topic }); });
  expect(mockOpenAttach).toHaveBeenCalledTimes(1);
  expect(mockEntered).toHaveBeenCalledTimes(1);
});

it('does not deliver a Topic read after the originating screen loses focus', async () => {
  let answer!: (value: TopicRead) => void;
  mockReadTopic.mockImplementation(() => new Promise<TopicRead>((resolve) => { answer = resolve; }));
  await mount();
  await act(async () => { actions.openTopic({ ...topic, sessions: [] }); });
  expect(mockReadTopic).toHaveBeenCalledTimes(1);
  expect(actions.openingSince).toEqual(expect.any(Number));
  await act(async () => { mockBlur?.(); });
  await act(async () => { answer({ kind: 'shown', topic }); });
  expect(actions.openingSince).toBeNull();
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockOpenAttach).not.toHaveBeenCalled();
  expect(mockEntered).not.toHaveBeenCalled();
});

it('drops early keys if the screen leaves before the Topic read finishes', async () => {
  let answer!: (value: TopicRead) => void;
  mockReadTopic.mockImplementation(() => new Promise<TopicRead>((resolve) => { answer = resolve; }));
  await mount(true);
  const move = sessionSwitch(holder);
  const token = move.pick();
  await act(async () => { actions.openTopic({ ...topic, sessions: [] }, undefined, token); });
  expect(move.input({ kind: 'bytes', bytes: Uint8Array.of(97) })).toBe(true);
  await act(async () => { mockBlur?.(); });
  expect(move.snapshot()).toMatchObject({ phase: 'idle', lost: { count: 1 } });
  await act(async () => { answer({ kind: 'shown', topic }); });
  expect(mockOpenAttach).not.toHaveBeenCalled();
});

it.each(['topic', 'session'] as const)('checks focus after the Host lookup for a %s entry', async (kind) => {
  let answer!: (value: Records) => void;
  mockLoad.mockImplementation(() => new Promise<Records>((resolve) => { answer = resolve; }));
  await mount();
  await act(async () => {
    if (kind === 'topic') actions.openTopic(topic);
    else actions.openSession('work');
  });
  expect(mockLoad).toHaveBeenCalledTimes(1);
  await act(async () => { mockBlur?.(); });
  await act(async () => { answer(records); });
  expect(mockOpenAttach).not.toHaveBeenCalled();
  expect(mockEntered).not.toHaveBeenCalled();
});

it('reads an Empty Topic when its card opens Add a Session, as a visit to its page on the Mac does', async () => {
  await mount();
  await act(async () => { actions.openTopic({ ...topic, state: 'empty', sessions: [] }); });
  expect(mockMarkTopicRead).toHaveBeenCalledWith('host', topic.id);
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/topic-add-session' }));
});

describe('a Topic tapped on a list that was old', () => {
  const board = (...ids: string[]) => ({
    sessions: [], pinned: [], no_topic: [], sidebar: null,
    unpinned: { kind: 'bench_line', below: [], above: ids.map((id) => ({
      kind: 'topic', mark: null, sessions: [], topic: { id, label: id, note: null, state: 'live' },
    })) },
  });

  it('says the Topic was closed when the newest snapshot no longer has it', async () => {
    mockNewest = board('other');
    mockReadTopic.mockResolvedValue({ kind: 'failed', error: 'This Topic no longer exists on the Host.' });
    await mount();

    await act(async () => { actions.openTopic({ ...topic, sessions: [] }); });

    expect(noticeTexts(renderer)).toEqual(['Could not open Topic', 'Topic was closed on the Mac.']);
  });

  it('gives the Host’s reason when the newest snapshot still has the Topic', async () => {
    mockNewest = board('topic');
    mockReadTopic.mockResolvedValue({ kind: 'failed', error: 'muxify exited with status 1' });
    await mount();

    await act(async () => { actions.openTopic({ ...topic, sessions: [] }); });

    expect(noticeTexts(renderer)).toEqual(['Could not open Topic', 'muxify exited with status 1', 'Try again']);
  });
});

it('marks an Empty Topic form opened from the Terminal for origin capture', async () => {
  await mount(true);
  await act(async () => { actions.openTopic({ ...topic, state: 'empty', sessions: [] }); });
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({
    pathname: '/topic-add-session',
    params: expect.objectContaining({ topicId: topic.id, fromAttach: '1' }),
  }));
});


it('does not replace a newer Attach after a plain Session Host lookup', async () => {
  let answer!: (value: Records) => void;
  mockLoad.mockImplementation(() => new Promise<Records>((resolve) => { answer = resolve; }));
  const newer = { state: () => ({ phase: { kind: 'connected' }, sessionName: 'newer', topic: null }) };
  mockOpenAttach.mockReturnValue(newer);
  await mount();
  await act(async () => { actions.openSession('older'); });
  await act(async () => {
    await holder.open({ host, destination: { sessionName: 'newer', topic: null }, zoomed: true });
  });
  await act(async () => { answer(records); });
  expect(holder.current()).toBe(newer);
  expect(mockOpenAttach).toHaveBeenCalledTimes(1);
  expect(mockEntered).not.toHaveBeenCalled();
});

it('reports a live Topic failure to the open chooser', async () => {
  mockReadTopic.mockResolvedValue({ kind: 'failed', error: 'Read failed' });
  const onError = jest.fn();
  await mount(true);
  await act(async () => { actions.openTopic({ ...topic, sessions: [] }, { isCurrent: () => true, onError }); });
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Read failed' }));
  expect(noticeTexts(renderer)).toEqual([]);
  expect(mockEntered).not.toHaveBeenCalled();
});

it('does not deliver a live Topic after its chooser closes', async () => {
  let answer!: (value: TopicRead) => void;
  let current = true;
  mockReadTopic.mockImplementation(() => new Promise<TopicRead>((resolve) => { answer = resolve; }));
  const onError = jest.fn();
  await mount(true);
  await act(async () => { actions.openTopic({ ...topic, sessions: [] }, { isCurrent: () => current, onError }); });
  current = false;
  await act(async () => { answer({ kind: 'shown', topic }); });
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockEntered).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it('opens a Topic in the Session of its Topic Place, and asks the Attach to go back to that Place', async () => {
  const two = { ...topic, sessions: [...topic.sessions, { id: '$2' as SessionId, name: 'play', windows: [] }] };
  const place = { hostId: host.id, owner: { kind: 'topic', topicId: topic.id }, session: 'play', window: { id: '@3', index: 2, name: 'editor' },
    pane: '%9', tab: null, at: '2026-11-15T10:00:00.000Z' };
  mockPlaceFor.mockResolvedValue(place);
  mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'play', topic: null }) });
  await mount();
  await act(async () => { actions.openTopic(two); });
  expect(mockPlaceFor).toHaveBeenCalledWith(host.id, { kind: 'topic', topicId: topic.id });
  expect(mockOpenAttach).toHaveBeenCalledWith(expect.objectContaining({
    destination: { sessionName: 'play', topic: { id: topic.id, seed: two }, restore: place },
  }));
});

describe('a Session with no Topic', () => {
  const TAB = { url: 'http://100.64.0.1:3000/', page: 'http://100.64.0.1:3000/docs', scrollY: 420, window: '@1' };
  const place = { hostId: host.id, owner: { kind: 'session', session: 'notes' }, session: 'notes',
    window: { id: '@3', index: 2, name: 'editor' }, pane: '%9', tab: TAB, at: '2026-11-15T10:00:00.000Z' };

  beforeEach(() => {
    mockPlaceFor.mockResolvedValue(place);
    mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'notes', topic: null }) });
  });

  it.each([
    ['a row on the Sessions tab', () => actions.openSession('notes')],
    ['a live Board Session card', () => actions.openBoardSession({ kind: 'board-session', card: { kind: 'live-session', session: '$4' as SessionId },
      name: 'notes', mark: null, pinned: false, section: 'unbenched' })],
  ])('opens from %s at its Session Place, and shows its Tab', async (_from, open) => {
    await mount();
    await act(async () => { open(); });
    expect(mockPlaceFor).toHaveBeenCalledWith(host.id, { kind: 'session', session: 'notes' });
    expect(mockOpenAttach).toHaveBeenCalledWith(expect.objectContaining({
      destination: { sessionName: 'notes', topic: null, restore: place },
    }));
    expect(mockEntered).toHaveBeenCalledWith(TAB);
  });

  it('shows no Tab when the Attach keeps a Topic that lists the Session', async () => {
    mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'notes', topic: { id: topic.id } }) });
    await mount();
    await act(async () => { actions.openSession('notes'); });
    expect(mockEntered).toHaveBeenCalledWith(null);
  });
});

describe('a tap on a Board Session card', () => {
  const dormant: BoardSessionRow = {
    kind: 'board-session', card: { kind: 'dormant-session', id: 's1' as BoardSessionId }, name: 'notes', mark: null, pinned: false, section: 'unbenched',
  };
  let pick: (index: number) => void;

  beforeEach(() => {
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_options, callback) => { pick = callback; });
    mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'notes', topic: null }) });
  });

  it('opens the Session of a live one', async () => {
    await mount();
    await act(async () => { actions.openBoardSession({ ...dormant, card: { kind: 'live-session', session: '$4' as SessionId } }); });
    expect(ActionSheetIOS.showActionSheetWithOptions).not.toHaveBeenCalled();
    expect(mockOpenAttach).toHaveBeenCalledWith(expect.objectContaining({ destination: { sessionName: 'notes', topic: null, restore: null } }));
  });

  it.each([[0, 'reopen'], [1, 'start-fresh']] as const)(
    'offers Reopen, Start Fresh and Cancel for a Dormant one, wakes it with choice %i, and opens the Session the Host names',
    async (index, wake) => {
      mockWakeBoardSession.mockResolvedValue({ kind: 'woke', session: 'notes+2' });
      await mount();
      await act(async () => { actions.openBoardSession(dormant); });
      expect(ActionSheetIOS.showActionSheetWithOptions).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'notes', options: ['Reopen', 'Start Fresh', 'Cancel'], cancelButtonIndex: 2 }), expect.any(Function));

      await act(async () => { pick(index); });

      expect(mockWakeBoardSession).toHaveBeenCalledWith(expect.objectContaining({ id: 'host' }), 's1', wake, expect.any(String), expect.any(Function));
      expect(mockReadTopic).not.toHaveBeenCalled();
      expect(mockOpenAttach).toHaveBeenCalledWith(expect.objectContaining({ destination: { sessionName: 'notes+2', topic: null, restore: null } }));
      expect(mockEntered).toHaveBeenCalledWith(null);
    },
  );

  it("shows the Host's reason when it refuses the wake, and opens nothing", async () => {
    mockWakeBoardSession.mockResolvedValue({ kind: 'failed', error: 'The Board Session s1 is gone.' });
    await mount();
    await act(async () => { actions.openBoardSession(dormant); });
    await act(async () => { pick(0); });

    expect(noticeTexts(renderer)).toEqual(['Could not Reopen', 'The Board Session s1 is gone.', 'Try again']);
    expect(mockOpenAttach).not.toHaveBeenCalled();
  });

  it('sends nothing on Cancel', async () => {
    await mount();
    await act(async () => { actions.openBoardSession(dormant); });
    await act(async () => { pick(2); });
    expect(mockWakeBoardSession).not.toHaveBeenCalled();
  });
});

it('names the Session that opens from a tap on its row, until the open ends', async () => {
  let answer!: (value: Records) => void;
  mockLoad.mockImplementation(() => new Promise<Records>((resolve) => { answer = resolve; }));
  await mount();
  await act(async () => { actions.openSession('notes'); });
  expect(actions).toMatchObject({ busy: true, busySession: 'notes', busyCard: null });

  await act(async () => { answer(records); });
  expect(actions).toMatchObject({ busy: false, busySession: null });
});

describe('Try again', () => {
  const dormant: BoardSessionRow = {
    kind: 'board-session', card: { kind: 'dormant-session', id: 's1' as BoardSessionId }, name: 'notes', mark: null, pinned: false, section: 'unbenched',
  };
  const tryAgain = () => act(async () => { noticeButton(renderer, 'Try again')!.props.onPress(); });
  const opened = { state: () => ({ phase: { kind: 'connecting' }, sessionName: 'notes+2', topic: null }) };

  beforeEach(() => {
    jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_options, callback) => callback(0));
  });

  it('reads and opens the same Topic again', async () => {
    mockReadTopic.mockResolvedValueOnce({ kind: 'failed', error: 'muxify exited with status 1' }).mockResolvedValueOnce({ kind: 'shown', topic });
    mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'work', topic: null }) });
    await mount();
    await act(async () => { actions.openTopic({ ...topic, sessions: [] }); });
    await tryAgain();
    expect(mockReadTopic).toHaveBeenCalledTimes(2);
    expect(mockReadTopic).toHaveBeenLastCalledWith('host', topic.id);
    expect(mockOpenAttach).toHaveBeenCalledWith(expect.objectContaining({ destination: expect.objectContaining({ sessionName: 'work' }) }));
  });

  it('wakes the same Board Session again after the Host refused the wake', async () => {
    mockWakeBoardSession.mockResolvedValueOnce({ kind: 'failed', error: 'The Host is busy.' }).mockResolvedValueOnce({ kind: 'woke', session: 'notes+2' });
    mockOpenAttach.mockReturnValue(opened);
    await mount();
    await act(async () => { actions.openBoardSession(dormant); });
    await tryAgain();
    expect(mockWakeBoardSession).toHaveBeenCalledTimes(2);
    expect(mockWakeBoardSession).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), 's1', 'reopen', expect.any(String), expect.any(Function));
    expect(mockOpenAttach).toHaveBeenCalledWith(expect.objectContaining({ destination: expect.objectContaining({ sessionName: 'notes+2' }) }));
  });

  it('opens the Session a wake named, and does not wake it a second time, when the open failed', async () => {
    mockWakeBoardSession.mockResolvedValue({ kind: 'woke', session: 'notes+2' });
    mockOpenAttach.mockImplementationOnce(() => { throw new Error('Connection refused'); }).mockReturnValue(opened);
    await mount();
    await act(async () => { actions.openBoardSession(dormant); });
    expect(noticeTexts(renderer)).toEqual(['Could not open Session', 'Connection refused', 'Try again']);
    await tryAgain();
    expect(mockWakeBoardSession).toHaveBeenCalledTimes(1);
    expect(mockOpenAttach).toHaveBeenCalledTimes(2);
    expect(mockOpenAttach).toHaveBeenLastCalledWith(expect.objectContaining({ destination: expect.objectContaining({ sessionName: 'notes+2' }) }));
  });

  it('sends Reopen for the same Topic again after the Host refused it', async () => {
    const send = sendCardOrder as jest.Mock;
    send.mockResolvedValueOnce({ kind: 'failed', error: 'The Host is busy.' }).mockResolvedValueOnce({ kind: 'changed' });
    mockReadTopic.mockResolvedValue({ kind: 'shown', topic });
    mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'work', topic: null }) });
    await mount();
    await act(async () => { actions.reopenSettled(topic.id); });
    expect(noticeTexts(renderer)).toEqual(['Could not Reopen', 'The Host is busy.', 'Try again']);
    await tryAgain();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'topic', id: topic.id }, { kind: 'wake', wake: 'reopen' }, expect.any(Function));
    expect(mockOpenAttach).toHaveBeenCalledTimes(1);
  });

  it('reads the Topic a Reopen woke, and does not Reopen it a second time, when the read failed', async () => {
    const send = sendCardOrder as jest.Mock;
    send.mockResolvedValue({ kind: 'changed' });
    mockReadTopic.mockResolvedValueOnce({ kind: 'failed', error: 'muxify exited with status 1' }).mockResolvedValueOnce({ kind: 'shown', topic });
    mockOpenAttach.mockReturnValue({ state: () => ({ phase: { kind: 'connecting' }, sessionName: 'work', topic: null }) });
    await mount();
    await act(async () => { actions.reopenSettled(topic.id); });
    await tryAgain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(mockReadTopic).toHaveBeenCalledTimes(2);
    expect(mockOpenAttach).toHaveBeenCalledTimes(1);
  });

  it('lets the newest tap win while another Session opens, and the older one stops', async () => {
    await mount();
    let answerFirst!: (value: Records) => void;
    mockLoad.mockImplementationOnce(() => new Promise<Records>((resolve) => { answerFirst = resolve; }));
    await act(async () => { actions.openSession('notes'); });
    mockLoad.mockResolvedValueOnce(records);
    await act(async () => { actions.openSession('logs'); });
    await act(async () => { answerFirst(records); });
    expect(mockOpenAttach).toHaveBeenCalledTimes(1);
    expect(noticeTexts(renderer)).toEqual([]);
  });
});


it('reopens a Settled Topic once, in place, and holds the result for a second', async () => {
  jest.useFakeTimers();
  try {
    let line: ReturnType<typeof useReopenHere> = null;
    function ScreenHere() {
      line = useReopenHere(host.id, { id: topic.id, view: { kind: 'failed', error: TOPIC_GONE, last: topic } });
      return null;
    }
    const shown = () : ReturnType<typeof useReopenHere> => line;
    const send = sendCardOrder as jest.Mock;
    send.mockResolvedValueOnce({ kind: 'failed', error: 'Busy' }).mockResolvedValueOnce({ kind: 'changed' });
    await act(async () => { renderer = create(<ScreenHere />); });
    expect(shown()?.text).toBe('Settled · Open again');
    const tap = shown()!.onPress!;
    await act(async () => { void tap(); void tap(); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(host, { kind: 'topic', id: topic.id }, { kind: 'wake', wake: 'reopen' }, expect.any(Function));
    await act(async () => { jest.advanceTimersByTime(999); });
    expect(shown()?.text).toBe('Opening…');
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(shown()?.text).toBe('Not opened · Try again');
    await act(async () => { void shown()!.onPress!(); });
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(shown()).toBeNull();
    expect(mockOpenAttach).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
