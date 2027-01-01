import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Button, Picker, ScrollView } from '@expo/ui/swift-ui';

import { CHROME } from '@/constants/app-theme';
import Home from '@/app/index';
import { answered, HOST_PROBLEM } from '@/domain/host-listing';
import type { KeyboardHandlers } from '@/keyboard/key-commands';
import { fakeHostServer, OLDER_HOST, refused } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';
import { noticeButton, noticeLabels } from '@/test-support/notice';
import { searchBar, toolbarMenuActions } from '@/test-support/toolbar';
import type { EnvironmentSnapshot, SessionId, TopicId } from '@/topics/environment';
import type { DisconnectReason } from '@/tmux/disconnect-reason';
import type { Freshness, HostTopics, Shown } from '@/topics/host-topics';
import { sessionPathRowsJson, type SessionPathRow } from '@/topics/session-paths';

const mockRouter = { push: jest.fn() };
const mockNavigation = { addListener: () => () => undefined, isFocused: () => mockFocused };
const mockUpdate = jest.fn();
const mockReopen = jest.fn();
const mockWake = jest.fn();
const mockOpenTopic = jest.fn();
const mockOpenSession = jest.fn();
const mockOpen = jest.fn();
const mockPaths = jest.fn();
const mockCopied: string[] = [];
let mockServer = fakeHostServer();
const mockVisit = jest.fn();
const mockSearch = { focus: jest.fn(), cancelSearch: jest.fn(), setText: jest.fn() };
let mockKeys: KeyboardHandlers = {};
let mockFocused = true;
/** The Session that opens from a tap, as `useHostEntry` reports it. */
let mockBusySession: string | null = null;
let mockAttachedHost: string | null = null;
let mockSettings: { homeTab?: string } = {};
let mockReading: { listing: unknown; topics: HostTopics; freshness: Freshness; sessionsOnly: boolean; hostRanksGoTo?: boolean; problem: DisconnectReason | null; retry: jest.Mock; trying: null; lastTry: null };
const mockPalette = CHROME;

// The push of the screen has ended, so its rows mount.
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    ...require('@/test-support/toolbar').mockStack,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({ id: 'host' }),
    useIsFocused: () => mockFocused,
    useNavigation: () => mockNavigation,
    useFocusEffect: (effect: () => void) => {
      const focused = mockFocused;
      React.useEffect(() => (focused ? effect() : undefined), [effect, focused]);
    },
  };
});
// Native views: the swipe shows the tab on show, as the accessibility tree does.
jest.mock('@/components/tab-swipe', () => ({
  TabSwipe: ({ tab, renderTab }: {
    tab: string;
    renderTab: (each: string, shown: string) => React.ReactNode;
  }) => renderTab(tab, tab),
}));
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@expo/ui/swift-ui', () => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements({
  useNativeState: (value: unknown) => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).useMockNativeState(value),
}));
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes'
    ? new Proxy({}, { get: (__, shape) => () => ({ shape }) })
    : (value: unknown) => ({ name, value }),
}));
jest.mock('@/components/tappable-row', () => ({ TAPPABLE_ROW: {}, DENSE_ROW_TEXT: {} }));
jest.mock('@/components/topic-marks', () => ({ MarkImage: () => null }));
// The budget has its own test. Here every row mounts in the first render.
jest.mock('@/hooks/use-row-budget', () => ({
  ...jest.requireActual('@/hooks/use-row-budget'),
  useRowBudget: (total: number) => ({ budget: total, more: () => {} }),
}));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/hooks/use-host-listing', () => ({ useHostListing: () => mockReading }));
jest.mock('@/hooks/use-host-entry', () => ({ useHostEntry: (_host: string, entered: () => void) => ({
  openSession: (name: string) => { mockOpenSession(name); entered(); }, openTopic: mockOpenTopic, wakeSession: mockWake, reopenSettled: mockReopen, openBoardSession: jest.fn(), busyCard: null,
  busySession: mockBusySession, notices: [],
}) }));
jest.mock('@/hooks/use-card-writes', () => ({ useCardWrites: () => ({ order: jest.fn(), close: jest.fn(), writing: () => false, notices: [] }) }));
jest.mock('@/keyboard/key-commands', () => ({ useScreenKeyboardShortcuts: (handlers: KeyboardHandlers) => { mockKeys = handlers; } }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({
  settings: mockSettings, appearance: 'dark', palette: mockPalette, update: mockUpdate, saveNotice: null,
}) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ lastOpened: () => null, subscribeLastOpened: () => () => {},
    load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }),
    recentSessionsFor: async () => [],
  }),
}));
jest.mock('@/tmux/attach-context', () => ({
  useAttachHolder: () => ({ current: () => null, disconnect: jest.fn() }),
  useCurrentAttach: () => mockAttachedHost && { hostId: mockAttachedHost },
  useAttachState: () => mockAttachedHost && { sessionName: 'api', sessionId: null, topic: null, phase: { kind: 'connected' } },
  useOpenSession: () => mockOpen,
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: async (text: string) => { mockCopied.push(text); return true; } }));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({ onServer: mockServer.onServer }) }));

const sid = (id: string) => id as SessionId;
const tid = (id: string) => id as TopicId;
const topicCard = (id: string, label: string) =>
  ({ kind: 'topic' as const, mark: null, sessions: [], topic: { id: tid(id), label, note: null, state: 'live' as const } });
const snapshot = (): EnvironmentSnapshot => ({
  sidebar: null,
  sessions: [
    { id: sid('$1'), name: 'api', activity: 0, mark: null, topic: null, windows: null },
    { id: sid('$2'), name: 'api/fix-login', activity: 0, mark: null, topic: tid('t1'), windows: null },
  ],
  pinned: [],
  unpinned: { above: [topicCard('t1', 'Fix login')], below: [] },
  no_topic: [sid('$1')],
});
const got = (shown: EnvironmentSnapshot): Shown => ({ received: { snapshot: shown, at: 0 }, doubt: null });
const path = (name: string): SessionPathRow => ({ kind: 'session_path', name, label: name, directory: `/work/${name}`, worktree: null, alsoIn: [], lastVisit: null });

let renderer: ReactTestRenderer;
async function mount(topics: HostTopics = { kind: 'listed', ...got(snapshot()) }, hostRanksGoTo = false) {
  mockReading = {
    listing: answered([{ name: 'api', windowCount: 1 }, { name: 'api/fix-login', windowCount: 2 }]),
    topics,
    freshness: { kind: 'current' },
    hostRanksGoTo,
    sessionsOnly: topics.kind === 'unavailable' && topics.last === null,
    problem: null,
    retry: jest.fn(),
    trying: null,
    lastTry: null,
  };
  await act(async () => { renderer = create(<Home />); });
  const field = searchBar(renderer);
  if (field) field.props.ref.current = mockSearch;
}
beforeEach(() => {
  jest.clearAllMocks();
  mockSettings = {};
  mockKeys = {};
  mockFocused = true;
  mockAttachedHost = null;
  mockPaths.mockResolvedValue([path('api'), path('web')]);
  mockServer = fakeHostServer();
  mockServer.answer = (payload) => ({ changed: { session_name: newSessionOf(payload)?.name } });
  // The Host's ranked rows for each `session_paths`, and the visits it records.
  mockServer.on.session_paths = async (asked) => sessionPathRowsJson(await mockPaths(asked));
  mockServer.on.visit_session_path = mockVisit;
  mockVisit.mockResolvedValue({});
  mockOpen.mockResolvedValue(undefined);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  jest.useRealTimers();
});

const newSessionOf = (payload: object) =>
  (payload as { environment?: { command: { new_session?: { directory: string; name: string } } } }).environment?.command.new_session;
/** The `new_session` writes the Host Server got. */
const newSessions = () => mockServer.requests.flatMap((payload) => newSessionOf(payload) ?? []);

/** What VoiceOver calls each button of the rows, in order. */
const rowLabels = () => labels();
/** What VoiceOver calls each button on screen, in order. */
/** What the user sees: the Go to list while it is open, which hides the tab under it from VoiceOver. */
const shownRoot = () => renderer.root.findAll((node) => node.props.testID === 'go-to-list')[0] ?? renderer.root;
const labels = () => [...shownRoot().findAllByType(Button).flatMap((node) => labelOf(node) ?? []), ...noticeLabels(renderer)];
const row = (label: string) => shownRoot().findAllByType(Button).find((node) => labelOf(node) === label) ?? noticeButton(renderer, label)!;
const READING = 'Reading folders…';
const goToLines = () => shownRoot()
  .findAllByType(Button)
  .map((node) => labelOf(node))
  .filter((line) => line !== undefined && line !== 'New Session here');
const readingShown = async () => {
  await act(async () => { jest.advanceTimersByTime(500); });
  return shownRoot().findAllByType('Text' as never).some((node) => node.props.children === READING);
};
const labelOf = (node: { props: { modifiers?: { name: string; value: unknown }[] } }) =>
  node.props.modifiers?.find((modifier) => modifier.name === 'accessibilityLabel')?.value as string | undefined;
function pendingPaths() {
  const answers: ((value: unknown) => void)[] = [];
  mockPaths.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  return (rows: ReturnType<typeof path>[]) => act(async () => { answers.shift()!(rows); });
}
const menu = () => [...toolbarMenuActions(renderer).keys()];
const tabs = () => shownRoot().findAllByType(Picker);
const focusGoTo = () => act(async () => { searchBar(renderer)!.props.onFocus(); });
const type = (text: string) => act(async () => { searchBar(renderer)!.props.onChangeText({ nativeEvent: { text } }); });

describe('a Session that opens from a tap', () => {
  afterEach(() => { mockBusySession = null; });

  it('shows a spinner in its row on the Sessions tab and in Go to', async () => {
    mockSettings = { homeTab: 'sessions' };
    mockBusySession = 'api';
    await mount();
    expect(row('Session api').findAllByType('ProgressView' as never)).toHaveLength(1);
    expect(row('Session api/fix-login').findAllByType('ProgressView' as never)).toHaveLength(0);

    await focusGoTo();
    expect(row('Session api').findAllByType('ProgressView' as never)).toHaveLength(1);
  });
});

describe('the Home view', () => {
  it.each(['board', 'sessions'] as const)('scrolls the view control before the first row of %s', async (homeTab) => {
    mockSettings = { homeTab };
    await mount();

    const list = shownRoot().findByType(ScrollView);
    const controls = list.findAll((node) => node.type === Picker || node.type === Button);
    expect(controls.map(labelOf)[0]).toBe('Home view');
    expect(controls.map(labelOf)).toContain(homeTab === 'board' ? 'Topic Fix login' : 'Session api');
  });

  it('opens on the Board, and keeps Sessions for every Host on a tap and on ⌥⌘T', async () => {
    await mount();

    expect(labels()).toEqual(expect.arrayContaining(['Topic Fix login', 'No Topic']));
    await act(async () => { tabs()[0]!.props.onSelectionChange('sessions'); });
    await act(async () => { mockKeys['switch-tab']!(); });

    expect(mockUpdate.mock.calls).toEqual([[{ homeTab: 'sessions' }], [{ homeTab: 'sessions' }]]);
  });

  it('shows every running Session on the Sessions tab that the user last chose, with its Actions', async () => {
    mockSettings = { homeTab: 'sessions' };
    await mount();

    // Remove from Topic for the Session in a Topic, Unbench for the one in No Topic.
    expect(rowLabels()).toEqual([
      'Rename Session…', 'Move to Topic…', 'Unbench', 'Kill Session…', 'Session api',
      'Rename Session…', 'Move to Topic…', 'Remove from Topic', 'Kill Session…', 'Session api/fix-login',
    ]);
  });
});

describe('the row of the Session the phone is attached to', () => {
  it('offers Disconnect and says nothing of the Connection', async () => {
    mockSettings = { homeTab: 'sessions' };
    mockAttachedHost = 'host';
    await mount();

    expect(rowLabels().slice(0, 6)).toEqual(['Rename Session…', 'Move to Topic…', 'Unbench', 'Kill Session…', 'Disconnect api', 'Session api']);
    expect(renderer.root.findAll((node) => node.props.children === 'Connected')).toHaveLength(0);
  });
});

describe('a Host that cannot be reached', () => {
  it.each(['board', 'sessions'] as const)('says so once on the %s tab, with one Try again that holds the Host again', async (tab) => {
    mockSettings = { homeTab: tab };
    await mount();
    mockReading = {
      ...mockReading,
      listing: HOST_PROBLEM,
      topics: { kind: 'host-problem', last: got(snapshot()) },
      problem: { kind: 'host-unreachable', detail: 'The Host did not answer in time.' },
    };
    // The Host's feed reads its hooks once for each change they announce, and the fake announces none: mount again.
    await act(async () => { renderer.unmount(); renderer = create(<Home />); });

    expect(menu().filter((item) => item.endsWith('Try again'))).toEqual([]);
    expect(renderer.root.findByProps({ testID: 'hosts-title' }).props.accessibilityLabel).toBe('Could not reach Dev Host · Try again');
    if (tab === 'board') expect(labels()).toContain('Topic Fix login');
    expect(labels().filter((label) => label === 'Try Dev Host again').length).toBeGreaterThan(0);
    await act(async () => renderer.root.findByProps({ testID: 'hosts-title' }).props.onPress());
    expect(mockReading.retry).toHaveBeenCalled();
    mockReading.retry.mockClear();
    await act(async () => row('Try Dev Host again').props.onPress());
    expect(mockReading.retry).toHaveBeenCalled();
  });
});

describe('in Sessions only', () => {
  it('keeps the saved Topics and the Sessions from tmux when the Host Server stops', async () => {
    await mount({ kind: 'unavailable', last: got(snapshot()), host: 'Dev Host', reason: 'stopped' });
    await focusGoTo();
    expect(labels()).toContain('Topic Fix login');
    expect(labels()).toContain('Session api');
  });

  it('has no group in Go to', async () => {
    await mount({ kind: 'unavailable', last: null, host: 'Dev Host', reason: 'the Host Server did not answer' });
    await focusGoTo();

    expect(goToLines()).toEqual([]);
  });
});

describe('the bar at the bottom', () => {
  it('has Go to and ＋, which on one Host opens New Topic at once', async () => {
    await mount();

    expect(searchBar(renderer)!.props.placeholder).toBe('Go to');
    // The Host's own items follow, in its submenu of the ⋯ menu.
    expect(menu()).toEqual(['New Topic', 'New Session at a folder', 'New Session', 'Mark All as Read', 'Hide']);

    toolbarMenuActions(renderer).get('New Topic')!.props.onPress();
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/new-topic', params: { hostId: 'host' } });
  });

  it('puts the keys in the Go to field for ⌘P', async () => {
    await mount();
    await act(async () => { mockKeys['go-to']!(); });

    expect(mockSearch.focus).toHaveBeenCalled();
  });

  it('stays while another screen covers it, so a pop shows it at once', async () => {
    await mount();
    mockFocused = false;
    await act(async () => { renderer.update(<Home />); });

    expect(searchBar(renderer)).toBeDefined();
  });

  it('stays on Home when Go to opened here is cancelled', async () => {
    mockAttachedHost = 'host';
    await mount();
    await act(async () => { searchBar(renderer)!.props.onFocus(); });
    await act(async () => { searchBar(renderer)!.props.onCancelButtonPress(); });

    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('is there before the Topics come, and a Go to typed then lists its rows once the Host answers', async () => {
    jest.useFakeTimers();
    mockPaths.mockResolvedValue([path('api')]);
    await mount({ kind: 'loading', last: null });
    expect(searchBar(renderer)!.props.placeholder).toBe('Go to');
    await focusGoTo();
    await type('api');

    mockReading = { ...mockReading, topics: { kind: 'listed', ...got(snapshot()) } };
    await act(async () => { renderer.update(<Home />); });
    await act(async () => { jest.runAllTimers(); });

    expect(searchBar(renderer)!.props.placeholder).toBe('Go to');
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login', 'Folder /work/api']);
  });
});

describe('Go to on a Host that ranks the list', () => {
  const frames = protocolFrames('6-go-to');
  const rankedAnswer = frames[3]!.end.ok;
  const withTagRows = frames[5]!.end.ok;

  async function ranked(answer = rankedAnswer) {
    mockServer.on.go_to = () => answer;
    await mount(undefined, true);
    await focusGoTo();
  }

  it.each(['host', 'other'])('sends the current Session only for the attached Host (%s)', async (hostId) => {
    mockAttachedHost = hostId;
    await ranked();
    const query = hostId === 'host' ? { query: '', current_session: 'api' } : { query: '' };
    expect(mockServer.requests.at(-1)).toEqual({ go_to: query });
  });

  it('keeps saved matches after a failed first read until Go to answers, even with no matches', async () => {
    jest.useFakeTimers();
    try {
      mockServer.on.go_to = () => { throw refused('Could not read.', 'config_invalid'); };
      await mount(undefined, true);
      await focusGoTo();
      expect(labels()).toContain('Topic Fix login');
      let answer!: (value: unknown) => void;
      mockServer.on.go_to = () => new Promise((resolve) => { answer = resolve; });
      await type('fix');
      expect(labels()).toContain('Topic Fix login');
      expect(labels()).toContain('Session api/fix-login');
      expect(labels()).not.toContain('Session api');
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(labels()).toContain('Topic Fix login');
      await act(async () => { answer({ sections: [] }); });
      expect(labels()).not.toContain('Topic Fix login');
      expect(labels()).not.toContain('Session api/fix-login');
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows the Host sections and row order and opens a Topic, a Board Session and a running Session by their targets', async () => {
    await ranked();
    expect(labels()).toEqual(['Topic Ship music', 'Reopen music-logs', 'Folder /code/music', 'Session muxify']);
    expect(mockPaths).not.toHaveBeenCalled();
    await act(async () => { row('Topic Ship music').props.onPress(); });
    expect(mockOpenTopic).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', state: 'live' }));
    await act(async () => { row('Reopen music-logs').props.onPress(); });
    expect(mockWake).toHaveBeenCalledWith('s1', 'reopen');
    await act(async () => { row('Session muxify').props.onPress(); });
    expect(mockOpenSession).toHaveBeenCalledWith('muxify');
  });

  /** The Sections whose header VoiceOver calls the group of the Dev Host. */
  const groupSections = () => shownRoot().findAll((node) => String(node.type) === 'Section'
    && node.findAll((inner) => typeof inner.props.children === 'string' && labelOf(inner) === 'Go to on Dev Host').length > 0);

  it("puts the Host's name on the Section of its first rows, so no empty Section stands under it", async () => {
    await ranked();
    const [group, ...more] = groupSections();
    expect(more).toEqual([]);
    expect(group.findAllByType(Button).map((node) => labelOf(node))[0]).toBe('Topic Ship music');
    // SwiftUI gives a Section's label to each of its rows, so the group's label is on the header only.
    expect(labelOf(group)).toBeUndefined();
  });

  it("keeps the Host's name on a Section of its own while the Host has not answered", async () => {
    mockServer.on.go_to = () => new Promise(() => {});
    await mount(undefined, true);
    await focusGoTo();
    const [group, ...more] = groupSections();
    expect(more).toEqual([]);
    expect(group.findAllByType(Button)).toEqual([]);
  });

  it('offers Copy Path, and no Paste Path, on the rows of a folder, which copies the folder and says so', async () => {
    mockCopied.length = 0;
    await ranked(protocolFrames('18-go-to-path')[3]!.end.ok);
    const items = () => shownRoot().findAllByType(Button).flatMap((node) => (typeof node.props.label === 'string' ? [node.props.label as string] : []));
    expect(items()).toEqual(['Copy Path', 'New Session here', 'Copy Path']);

    const copies = shownRoot().findAllByType(Button).filter((node) => node.props.label === 'Copy Path');
    await act(async () => { copies[1]!.props.onPress(); });
    expect(mockCopied).toEqual(['/home/me/code/muxify']);
    expect(shownRoot().findAllByType('Text' as never).map((node) => node.props.children)).toContain('Path copied');
  });

  it('offers no Copy Path on the rows of a Host that sends no folder', async () => {
    await ranked();
    expect(shownRoot().findAllByType(Button).some((node) => node.props.label === 'Copy Path')).toBe(false);
  });

  it('opens the Session Path at its directory with the launch name the Host sent', async () => {
    await ranked();
    await act(async () => { row('Folder /code/music').props.onPress(); });
    expect(newSessions()).toEqual([{ directory: '/code/music', name: 'music' }]);
  });

  it('shows the empty-field answer as soon as the user clears a query', async () => {
    jest.useFakeTimers();
    try {
      await ranked();
      mockServer.on.go_to = () => withTagRows;
      await type('#back');
      await act(async () => { jest.runAllTimers(); });
      expect(labels()).toEqual(['Topic Ship music']);
      mockServer.on.go_to = () => rankedAnswer;
      await type('');
      expect(labels()).toContain('Folder /code/music');
    } finally {
      jest.useRealTimers();
    }
  });

  it('highlights Swift Character offsets across an emoji family and a combining accent', async () => {
    const title = { text: 'A👨‍👩‍👧‍👦e\u0301Z', marks: [1, 2] };
    await ranked({ sections: [{ id: 'topics', title: null, rows: [{ ...rankedAnswer.sections[0].rows[0], title }] }] });
    // The bold parts of the rows, inside the row Buttons: the group's header is bold too.
    const bold = shownRoot().findAllByType(Button).flatMap((button) => button.findAll((node) => String(node.type) === 'Text' &&
      node.props.modifiers?.some((m: { name: string }) => m.name === 'bold')));
    expect(bold.map((part) => part.props.children)).toEqual(['👨‍👩‍👧‍👦e\u0301']);
  });

  it('opens each time as a new search, with no rows from the last open', async () => {
    await ranked();
    expect(labels()).toContain('Topic Ship music');
    await type('ship');
    // iOS empties the field after its Cancel, as a change of the text.
    await act(async () => { searchBar(renderer)!.props.onCancelButtonPress(); });
    const asked = mockServer.requests.length;
    await type('');
    expect(mockServer.requests).toHaveLength(asked);

    let answer!: (value: unknown) => void;
    mockServer.on.go_to = () => new Promise((resolve) => { answer = resolve; });
    await focusGoTo();
    expect(labels()).not.toContain('Topic Ship music');
    await act(async () => { answer(rankedAnswer); });
    expect(labels()).toContain('Topic Ship music');
  });

  it('reopens a Settled Topic by id', async () => {
    const topic = rankedAnswer.sections[0].rows[0];
    await ranked({ sections: [{ id: 'settled', title: 'Settled', rows: [{ ...topic, target: { settled: { id: 'closed' } } }] }] });
    await act(async () => { row('Reopen Ship music').props.onPress(); });
    expect(mockReopen).toHaveBeenCalledWith('closed');
  });

  it('shows no row for a Tag that the Host still lists, and asks with no Tag', async () => {
    await ranked(withTagRows);
    expect(labels()).toEqual(['Topic Ship music']);
    expect(mockServer.requests.at(-1)).toEqual({ go_to: { query: '' } });
  });

  describe('on a slow link', () => {
    /** The `go_to` requests that wait for an answer, by the text they ask for. */
    let waiting: Record<string, { answer(value: unknown): void; fail(error: unknown): void }>;
    const texts = () => renderer.root.findAllByType('Text' as never).map((node) => node.props.children);
    const goToRequests = () => mockServer.requests.filter((payload) => 'go_to' in payload);

    beforeEach(async () => {
      jest.useFakeTimers();
      await ranked();
      waiting = {};
      mockServer.on.go_to = (payload) => new Promise((resolve, reject) => {
        waiting[(payload as { query: string }).query] = { answer: resolve, fail: reject };
      });
    });
    afterEach(() => { jest.useRealTimers(); });

    it('keeps the rows and says that it reads from the keystroke, lets the replaced read finish, and drops its late answer', async () => {
      const before = labels();
      const sent = goToRequests().length;
      await type('m');
      expect(goToRequests()).toHaveLength(sent);
      expect(labels()).toEqual(before);

      await act(async () => { jest.advanceTimersByTime(150); });
      await type('mu');
      await act(async () => { jest.advanceTimersByTime(150); });
      expect(mockServer.cancelled).toEqual([]);

      await act(async () => { waiting.m!.answer(withTagRows); });
      await act(async () => { jest.advanceTimersByTime(500); });
      expect(labels()).toEqual(before);
      expect(texts()).toContain('Searching…');

      await act(async () => { waiting.mu!.answer(withTagRows); });
      await act(async () => { jest.advanceTimersByTime(500); });
      expect(labels()).toEqual(['Topic Ship music']);
      expect(texts()).not.toContain('Searching…');
    });

    it('runs two searches at most and asks only for the latest waiting text', async () => {
      for (const word of ['m', 'mu', 'mux', 'muxi']) {
        await type(word);
        await act(async () => { jest.advanceTimersByTime(150); });
      }
      expect(Object.keys(waiting)).toEqual(['m', 'mu']);
      await act(async () => { waiting.m!.answer(withTagRows); });
      expect(Object.keys(waiting)).toEqual(['m', 'mu', 'muxi']);
      await act(async () => { waiting.muxi!.answer(rankedAnswer); });
      await act(async () => { waiting.mu!.answer(withTagRows); });
      expect(labels()).toContain('Session muxify');
    });

    it('keeps only matching rows while the Host reads and after it refuses', async () => {
      await type('ship');
      expect(labels()).toEqual(['Topic Ship music']);
      await act(async () => { jest.advanceTimersByTime(150); });
      await act(async () => { waiting.ship!.fail(refused('Could not read.', 'config_invalid')); });
      expect(labels()).toContain('Topic Ship music');
      expect(labels()).not.toContain('Session muxify');
    });

    it('offers Try again for a failed read, and shows at once that it tries again', async () => {
      await type('x');
      await act(async () => { jest.advanceTimersByTime(150); });
      await act(async () => { jest.advanceTimersByTime(8000); });
      expect(texts()).toContain('Still searching…');
      await act(async () => { waiting.x!.fail(refused('The Config is broken.', 'config_invalid')); });
      expect(noticeButton(renderer, 'Try again')).toBeFalsy();
      const retry = row('Not updated · Try again').props.onPress;
      const before = goToRequests().length;
      await act(async () => { retry(); retry(); });
      expect(goToRequests()).toHaveLength(before + 1);
      expect(texts()).toContain('Searching…');
      await act(async () => { waiting.x!.answer(withTagRows); });
      await act(async () => { jest.advanceTimersByTime(999); });
      expect(texts()).toContain('Searching…');
      await act(async () => { jest.advanceTimersByTime(1); });
      expect(texts()).not.toContain('Searching…');
      expect(labels()).toEqual(['Topic Ship music']);
    });

    it('waits on Return for the answer to the text typed, then opens its first row', async () => {
      await type('ship');
      await act(async () => { searchBar(renderer)!.props.onSearchButtonPress(); });
      expect(mockOpenTopic).not.toHaveBeenCalled();

      await act(async () => { jest.advanceTimersByTime(150); });
      await act(async () => { waiting.ship!.answer(rankedAnswer); });
      expect(mockOpenTopic).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    });
  });
});

describe('Go to', () => {
  it('shows one list in place of the tab: the running Sessions with their Topic, then the folders', async () => {
    await mount();
    await focusGoTo();

    expect(tabs()).toEqual([]);
    expect(labels().filter((label) => label !== 'New Session here')).toEqual(['Session api', 'Session api/fix-login', 'Folder /work/api', 'Folder /work/web']);
  });

  it('asks the Host Server for the folders of an empty field, and draws them in its order after the running Sessions', async () => {
    mockPaths.mockResolvedValue([path('web'), path('api')]);
    await mount();
    await focusGoTo();

    expect(mockPaths).toHaveBeenCalledWith({});
    expect(labels().filter((label) => label !== 'New Session here')).toEqual(['Session api', 'Session api/fix-login', 'Folder /work/web', 'Folder /work/api']);
  });

  it('matches the running Sessions by the text in the field, and asks the Host for the folders', async () => {
    jest.useFakeTimers();
    await mount();
    await focusGoTo();
    mockPaths.mockResolvedValue([path('web')]);
    await type('login');
    await act(async () => { jest.runAllTimers(); });
    jest.useRealTimers();

    expect(mockPaths).toHaveBeenLastCalledWith({ query: 'login' });
    expect(labels().filter((label) => label !== 'New Session here')).toEqual(['Session api/fix-login', 'Folder /work/web']);
  });

  it('goes to a running Session, and shows the tab again', async () => {
    await mount();
    await focusGoTo();
    await act(async () => { row('Session api/fix-login').props.onPress(); });

    expect(mockOpenSession).toHaveBeenCalledWith('api/fix-login');
    expect(mockRouter.push).toHaveBeenCalledWith('/terminal');
    expect(mockSearch.cancelSearch).toHaveBeenCalled();
    expect(tabs()).toHaveLength(1);
  });

  it('goes to the Session in no Topic that runs at a folder, makes none, and records the folder visit on an older Host', async () => {
    mockServer.become(OLDER_HOST);
    await mount();
    await focusGoTo();
    await act(async () => { row('Folder /work/api').props.onPress(); });

    expect(mockOpenSession).toHaveBeenCalledWith('api');
    expect(newSessions()).toEqual([]);
    expect(mockVisit).toHaveBeenCalledWith({ folder: '/work/api' });
  });

  it('makes a Session at a folder where none runs, opens it, and records the folder visit on an older Host', async () => {
    mockServer.become(OLDER_HOST);
    await mount();
    await focusGoTo();
    await act(async () => { row('Folder /work/web').props.onPress(); });

    expect(newSessions()).toEqual([{ directory: '/work/web', name: 'web' }]);
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ destination: { sessionName: 'web', topic: null } }));
    expect(mockVisit).toHaveBeenCalledWith({ folder: '/work/web' });
    expect(mockRouter.push).toHaveBeenCalledWith('/terminal');
  });

  it('makes one more Session with a +2 name for New Session here, and for ⌘↩ on the row', async () => {
    await mount();
    await focusGoTo();
    const [here] = renderer.root.findAllByType(Button).filter((node) => node.props.label === 'New Session here');
    await act(async () => { here!.props.onPress(); });

    expect(newSessions()).toEqual([{ directory: '/work/api', name: 'api+2' }]);

    await focusGoTo();
    await act(async () => { mockKeys['list-down']!(); });
    await act(async () => { mockKeys['list-down']!(); });
    await act(async () => { mockKeys['list-down']!(); });
    await act(async () => { mockKeys['new-session-here']!(); });
    expect(newSessions().at(-1)).toEqual({ directory: '/work/web', name: 'web' });
  });

  it('picks the row that ↓ moved to on Return, from a hardware keyboard and from the software one', async () => {
    await mount();
    await focusGoTo();
    await act(async () => { mockKeys['list-down']!(); });
    await act(async () => { mockKeys['list-pick']!(); });
    expect(mockOpenSession).toHaveBeenLastCalledWith('api/fix-login');

    await focusGoTo();
    await act(async () => { searchBar(renderer)!.props.onSearchButtonPress(); });
    expect(mockOpenSession).toHaveBeenLastCalledWith('api');
  });

  it('has the List Keys only while the list is on show, and closes on Escape', async () => {
    await mount();
    expect(mockKeys['list-pick']).toBeUndefined();

    await focusGoTo();
    await act(async () => { mockKeys['list-close']!(); });

    expect(tabs()).toHaveLength(1);
    expect(mockKeys['list-pick']).toBeUndefined();
  });

  it('keeps the list and says why when the Host refuses the folder, and sends a new Request on Retry', async () => {
    mockServer.answer = () => { throw refused('No folder at /work/web.', 'session_path_unavailable'); };
    await mount();
    await focusGoTo();
    await act(async () => { row('Folder /work/web').props.onPress(); });

    expect(renderer.root.findAllByType('Text' as never).map((node) => node.props.children)).toContain('No folder at /work/web. · Try again');
    expect(mockRouter.push).not.toHaveBeenCalled();

    await act(async () => { row('No folder at /work/web. · Try again').props.onPress(); });
    const [first, second] = mockServer.writes();
    expect(mockServer.writes()).toHaveLength(2);
    expect(second!.request).not.toBe(first!.request);
  });
});

describe('Go to while the Host reads the folders', () => {
  it('says so above the rows on show, keeps them for a tap, and stops when the answer comes', async () => {
    jest.useFakeTimers();
    const answer = pendingPaths();
    await mount();
    await focusGoTo();

    expect(await readingShown()).toBe(true);
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login']);
    await act(async () => { mockKeys['list-down']!(); mockKeys['list-down']!(); mockKeys['list-down']!(); });
    await act(async () => { mockKeys['list-pick']!(); });
    expect(mockOpenSession).toHaveBeenLastCalledWith('api/fix-login');

    // The pick closed Go to, which dropped its read. The new open asks again.
    await focusGoTo();
    await answer([path('old')]);
    expect(await readingShown()).toBe(true);
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login']);
    await answer([path('web')]);
    expect(await readingShown()).toBe(false);
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login', 'Folder /work/web']);
  });

  it('says it once, in place of Nothing matches, while no row matches', async () => {
    jest.useFakeTimers();
    pendingPaths();
    await mount();
    await focusGoTo();
    await type('zzz');
    await act(async () => { jest.advanceTimersByTime(150); });
    expect(await readingShown()).toBe(true);
    await act(async () => { jest.advanceTimersByTime(7350); });
    expect(shownRoot().findAllByType('Text' as never).map((node) => node.props.children)).toContain('Still searching…');
    expect(goToLines()).toEqual([]);
    expect(renderer.root.findAllByType('Text' as never).filter((node) => node.props.children === 'Nothing matches.')).toEqual([]);
  });

  it('opens each time as a new search, with no folders from the last open', async () => {
    await mount();
    await focusGoTo();
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login', 'Folder /work/api', 'Folder /work/web']);
    await act(async () => { searchBar(renderer)!.props.onCancelButtonPress(); });

    jest.useFakeTimers();
    const answer = pendingPaths();
    await focusGoTo();
    expect(await readingShown()).toBe(true);
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login']);
    await answer([path('web')]);
    expect(await readingShown()).toBe(false);
    expect(goToLines()).toEqual(['Session api', 'Session api/fix-login', 'Folder /work/web']);
  });
});

describe('New Session at a folder', () => {
  it('lists the folders only, and always makes a Session, with a free name', async () => {
    await mount();
    await act(async () => { toolbarMenuActions(renderer).get('New Session at a folder')!.props.onPress(); });

    expect(mockSearch.focus).toHaveBeenCalled();
    expect(searchBar(renderer)!.props.placeholder).toBe('New Session at a folder');
    expect(labels()).toEqual(['Folder /work/api', 'Folder /work/web']);

    await act(async () => { row('Folder /work/api').props.onPress(); });
    expect(newSessions()).toEqual([{ directory: '/work/api', name: 'api+2' }]);
    expect(mockOpenSession).not.toHaveBeenCalled();
  });
});
