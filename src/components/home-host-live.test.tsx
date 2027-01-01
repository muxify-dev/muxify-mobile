import React from 'react';
import { Alert, AppState, type AlertButton } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Button } from '@expo/ui/swift-ui';

import { CHROME } from '@/constants/app-theme';
import Home from '@/app/index';
import { QUIET_MS } from '@/domain/viewport-probe';
import { CAP_MS, OWN_PUSH_MS, SETTLE_MS } from '@/domain/touch-hold';
import { SLIDE_MS } from '@/hooks/use-touch-hold';
import { TabSwipe } from '@/components/tab-swipe';
import { HostProblem } from '@/ssh/failures';
import { followListing, type ListingFeed } from '@/ssh/host-listing-feed';
import type { HostServer, HostServerState } from '@/ssh/host-server';
import { protocolFrames } from '@/test-support/protocol-frames';
import { toolbarBadge, toolbarMenuActions } from '@/test-support/toolbar';
import { noticeButton, noticeLabels, noticeTexts } from '@/test-support/notice';
import type { DisconnectReason } from '@/tmux/disconnect-reason';
import type { HostCliState } from '@/topics/host-cli-install';

/**
 * Home with one Host, through a fake Host Server: the real Listing feed and
 * the real hook, on a registry that the test drives.
 */

const mockRouter = { push: jest.fn() };
const mockSend = jest.fn();
const mockTmuxSend = jest.fn();
let mockSettings: Record<string, unknown> = {};
const mockRelease = jest.fn();
let mockFocused = true;
const mockFocusListeners = new Set<(focused: boolean) => void>();
const focus = (focused: boolean) => act(async () => { mockFocused = focused; for (const listener of mockFocusListeners) listener(focused); });
let mockConnections: Record<string, unknown>;
const mockPalette = CHROME;
/** The Session that the app's Attach holds on this Host, or null for no Attach. */
let mockAttached: string | null = null;

// The push of the screen has ended, so its rows mount.
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-router', () => {
  const React = require('react');
  const useFocused = () => {
    const [focused, setFocused] = React.useState(mockFocused);
    React.useEffect(() => {
      mockFocusListeners.add(setFocused);
      setFocused(mockFocused);
      return () => { mockFocusListeners.delete(setFocused); };
    }, []);
    return focused;
  };
  return {
    ...require('@/test-support/toolbar').mockStack,
    useRouter: () => mockRouter,
    useLocalSearchParams: () => ({ id: 'host' }),
    useIsFocused: useFocused,
    useNavigation: () => ({ addListener: () => () => undefined, isFocused: () => mockFocused }),
    useFocusEffect: (effect: () => void) => {
      const focused = useFocused();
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
jest.mock('@/components/topic-marks', () => ({ MarkImage: ({ mark }: { mark: string }) => require('react').createElement('Mark', { mark }) }));
// The budget has its own test. Here every row mounts in the first render.
jest.mock('@/hooks/use-row-budget', () => ({
  ...jest.requireActual('@/hooks/use-row-budget'),
  useRowBudget: (total: number) => ({ budget: total, more: () => {} }),
}));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
const mockOpenTopic = jest.fn();
jest.mock('@/hooks/use-host-entry', () => ({ useHostEntry: () => ({ openSession: jest.fn(), openTopic: mockOpenTopic, openBoardSession: jest.fn(), busyCard: null, notices: [] }) }));
jest.mock('@/hooks/use-go-to-paths', () => {
  // A Go to list that was never asked: these tests are about the Listing.
  const unasked = { isPending: false, data: undefined, dataKey: undefined, error: null, ask: () => {}, retry: () => {}, cancel: () => {}, forget: () => {}, whenAnswered: () => {} };
  return { ...jest.requireActual('@/hooks/use-go-to-paths'), useHostGoTo: () => unasked, useGoToPaths: () => unasked };
});
jest.mock('@/topics/act-on-card', () => ({
  ...jest.requireActual('@/topics/act-on-card'),
  sendCardOrder: (...args: unknown[]) => mockSend(...args),
  closeTopic: (...args: unknown[]) => mockSend(...args),
}));
jest.mock('@/topics/tmux-order', () => ({
  ...jest.requireActual('@/topics/tmux-order'),
  sendTmuxOrder: (...args: unknown[]) => mockTmuxSend(...args),
}));
jest.mock('@/keyboard/key-commands', () => ({ useScreenKeyboardShortcuts: () => {} }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({
  settings: mockSettings, appearance: 'dark', palette: mockPalette, update: jest.fn(), saveNotice: null,
}) }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ lastOpened: () => null, subscribeLastOpened: () => () => {},
    load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }),
    listingFor: async () => null,
    recentSessionsFor: async () => [],
  }),
}));
jest.mock('@/tmux/attach-context', () => ({
  useAttachHolder: () => ({ current: () => null, disconnect: jest.fn() }),
  useCurrentAttach: () => (mockAttached === null ? null : { hostId: 'host' }),
  useAttachState: (attach: unknown) => (attach === null ? null : { sessionName: mockAttached, sessionId: null, phase: { kind: 'connected' } }),
  useOpenSession: jest.fn(),
}));
jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => mockConnections }));

/** A Host Server that the test moves and pushes snapshots from. */
function fakeServer(initial: HostServerState) {
  let state = initial;
  const listeners = new Set<(state: HostServerState) => void>();
  const items: ((item: unknown) => void)[] = [];
  const subscriptions: object[] = [];
  const never = () => Object.assign(new Promise<unknown>(() => {}), { cancel: () => {} });
  const server: HostServer = {
    state: () => state,
    onState: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request: never,
    subscribe: (payload, onItem) => {
      subscriptions.push(payload);
      items.push(onItem);
      return never();
    },
    installAnswered: () => {},
    tryAgain: () => {},
    close: () => {},
  };
  return {
    server,
    subscriptions,
    become(next: HostServerState) {
      state = next;
      for (const listener of [...listeners]) listener(next);
    },
    push: (item: unknown) => act(async () => { items[items.length - 1]!(item); }),
    /** A push on the `nth` subscription, such as one that ran before the app went to the background. */
    pushOn: (nth: number, item: unknown) => act(async () => { items[nth]!(item); }),
  };
}

const T0 = { kind: 'topic', id: 't0' };

/** A snapshot as the Host Server pushes it: one Session in a Topic In Play for each label. */
const snapshotItem = (...labels: string[]) => ({
  no_topic: [],
  pinned: [],
  sessions: labels.map((label, index) => ({
    activity: 1763100000, id: `$${index}`, mark: null, name: label.toLowerCase(), topic: `t${index}`,
    windows: [{ active: true, id: `@${index}`, index: 0, mark: null, name: 'shell' }],
  })),
  sidebar: { sessions: true, topics: true },
  tags: [],
  unpinned: {
    below: [], kind: 'bench_line',
    above: labels.map((label, index) => ({
      kind: 'topic', mark: null, sessions: [`$${index}`],
      topic: { id: `t${index}`, label, note: null, state: 'live', tags: [] },
    })),
  },
});

const benched = (label: string) => ({
  kind: 'topic', mark: null, sessions: [],
  topic: { id: `t${label}`, label, note: null, state: 'empty', tags: [] },
});

/**
 * The snapshot of the board fixture, which has two Dormant Board Sessions
 * above the Bench line in the form of `bench-line`: the fixture itself pins
 * the older `in_play` form, which the Host sends only to a phone without the
 * capability.
 */
function boardFixtureItem(below: object[] = []) {
  const item = protocolFrames('5-board').find((frame) => frame.kind === 'item' && 'pinned' in frame.item)!.item;
  const { places, guests } = item.unpinned;
  return { ...item, unpinned: { kind: 'bench_line', above: [...places, ...guests], below } };
}

let renderer: ReactTestRenderer;
let feed: ListingFeed;
let hostCli: HostCliState;
let read: jest.Mock;
const listingListeners = new Set<(hostId: string) => void>();
const listingChanged = () => { for (const listener of [...listingListeners]) listener('host'); };
let problem: DisconnectReason | null;
const problemListeners = new Set<(hostId: string) => void>();
/** The Host Problem as the Connections set and clear it. */
const setProblem = (reason: DisconnectReason | null) => {
  problem = reason;
  for (const listener of [...problemListeners]) listener('host');
};

/** A new Connection, whose Host Server the registry follows from now on. */
function connect(initial: HostServerState) {
  const fake = fakeServer(initial);
  const mine = followListing(fake.server);
  feed = mine;
  mine.onChange(() => { if (feed === mine) listingChanged(); });
  listingChanged();
  return fake;
}

async function mount() {
  await act(async () => { renderer = create(<Home />); });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
  mockAttached = null;
  hostCli = { kind: 'idle' };
  problem = null;
  problemListeners.clear();
  read = jest.fn(async () => [{ name: 'api', windowCount: 1 }]);
  mockSend.mockResolvedValue({ kind: 'changed' });
  mockTmuxSend.mockResolvedValue({ kind: 'changed' });
  mockSettings = {};
  mockConnections = {
    hold: jest.fn(async () => mockRelease),
    listing: () => feed.current(),
    subscribeListing: (listener: (hostId: string) => void) => {
      listingListeners.add(listener);
      return () => listingListeners.delete(listener);
    },
    hostCli: () => hostCli,
    subscribeHostCli: () => () => {},
    subscribeLifecycle: () => () => {},
    problem: () => problem,
    subscribeProblem: (listener: (hostId: string) => void) => {
      problemListeners.add(listener);
      return () => problemListeners.delete(listener);
    },
    read,
    write: jest.fn(),
  };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  jest.useRealTimers();
});

/** A card write whose result the Host pushes before it answers, as the Host Server does: the Listing shows at the answer (ADR 0081). */
async function writeThenPush(press: () => void, push: () => Promise<unknown>) {
  let answer!: () => void;
  mockSend.mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve({ kind: 'changed' }); }));
  await act(async () => { press(); });
  await push();
  await act(async () => { answer(); });
}

/** What the user sees: the Go to list while it is open, which hides the tab under it from VoiceOver. */
const shownRoot = () => renderer.root.findAll((node) => node.props.testID === 'go-to-list')[0] ?? renderer.root;
const labels = () => [
  ...shownRoot().findAllByType(Button).flatMap((node) =>
    (node.props.modifiers ?? []).flatMap((modifier: { name: string; value: unknown }) => (modifier.name === 'accessibilityLabel' ? [modifier.value as string] : []))),
  ...noticeLabels(renderer),
];
const button = (label: string) => shownRoot().findAllByType(Button)
  .find((node) => node.props.modifiers?.some((modifier: { name: string; value: unknown }) => modifier.name === 'accessibilityLabel' && modifier.value === label)) ?? noticeButton(renderer, label)!;
/** The Wait shows 0.5 s after it starts (ADR 0060). */
const waitShows = () => act(async () => { jest.advanceTimersByTime(500); });
/** A change that moves a row shows SETTLE_MS after it arrives (ADR 0078). Needs fake timers. */
const rowsSettle = () => act(async () => { jest.advanceTimersByTime(SETTLE_MS); });
const labelled = (label: string) => shownRoot().findAllByType(Button)
  .filter((node) => node.props.modifiers?.some((modifier: { name: string; value: unknown }) => modifier.name === 'accessibilityLabel' && modifier.value === label));
const texts = () => [...shownRoot().findAllByType('Text' as never).map((node) => node.props.children), ...noticeTexts(renderer)];
const topics = () => labels().filter((label) => label.startsWith('Topic '));
const HEADER: string[] = [];
const SESSIONS_ONLY_HEADER: string[] = [];
/** What VoiceOver calls each button of the rows, in order, after the header's. */
const rowLabels = (header: readonly string[] = HEADER) => {
  const all = labels();
  expect(all.slice(0, header.length)).toEqual(header);
  return all.slice(header.length);
};
const title = () => renderer.root.findByProps({ testID: 'hosts-title' });
const statusTexts = () => title().props.accessibilityLabel === 'Hosts' ? [] : [title().props.accessibilityLabel as string];
const statusItem = (text: string) => toolbarMenuActions(renderer).get(text);
const PROBLEM_ITEM = 'Could not reach Dev Host · Try again';

describe('a live Host on Home', () => {
  it('says once that it cannot reach the Host, and holds it again when any use reaches it', async () => {
    const unreachable = { kind: 'host-unreachable', detail: 'Connection refused' } as const;
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    (mockConnections.hold as jest.Mock).mockImplementation(async () => {
      setProblem(unreachable);
      throw new HostProblem(unreachable);
    });
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    await mount();

    await act(async () => { jest.advanceTimersByTime(7999); });
    expect(statusTexts()).toEqual([]);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(statusTexts()).toEqual(['Dev Host is slow']);
    await act(async () => { jest.advanceTimersByTime(10000); });
    expect(statusTexts()).toEqual(['Dev Host not answering']);
    expect(labels().filter((label) => label === 'Try again' || label === 'Retry')).toEqual([]);
    // No line of the list says it, and no row moves for it.
    expect(texts()).not.toContain('Could not reach Dev Host');

    const calls = (mockConnections.hold as jest.Mock).mock.calls.length;
    (mockConnections.hold as jest.Mock).mockResolvedValue(mockRelease);
    await act(async () => { setProblem(null); });
    await rowsSettle();

    expect(mockConnections.hold).toHaveBeenCalledTimes(calls + 1);
    expect(statusTexts()).toEqual(['Host Server not answering']);
    await server.push(snapshotItem('Ship'));
    expect(statusTexts()).toEqual([]);
  });

  it('keeps the problem in the header while it tries again, and takes no second tap until the hold ends', async () => {
    const unreachable = { kind: 'host-unreachable', detail: 'Connection refused' } as const;
    connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    (mockConnections.hold as jest.Mock).mockImplementation(async () => {
      setProblem(unreachable);
      throw new HostProblem(unreachable);
    });
    jest.useFakeTimers();
    await mount();
    await act(async () => { jest.advanceTimersByTime(60000); });
    expect(statusTexts()).toEqual(['No answer · Try now']);
    const tried = (mockConnections.hold as jest.Mock).mock.calls.length;
    let fail!: () => void;
    (mockConnections.hold as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new HostProblem(unreachable));
    }));
    const retry = title().props.onPress;
    await act(async () => { retry(); retry(); });
    expect(statusTexts()).toEqual(['Trying now…']);
    expect(title().props.disabled).toBe(true);
    expect(mockConnections.hold).toHaveBeenCalledTimes(tried + 1);
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(statusTexts()).toEqual(['Still trying…']);
    await act(async () => { fail(); });
    expect(statusTexts()).toEqual(['No answer · Try now']);
    expect(title().props.disabled).toBe(false);
  });

  it('keeps the tapped line busy for one second even if the answer is immediate', async () => {
    const unreachable = { kind: 'host-unreachable', detail: 'Connection refused' } as const;
    connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    (mockConnections.hold as jest.Mock).mockImplementation(async () => { throw new HostProblem(unreachable); });
    jest.useFakeTimers();
    await mount();
    await act(async () => { jest.advanceTimersByTime(60000); });
    await act(async () => { title().props.onPress(); });
    await act(async () => { jest.advanceTimersByTime(999); });
    expect(statusTexts()).toEqual(['Trying now…']);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(statusTexts()).toEqual(['No answer · Try now']);
  });

  it('edits the Host after a sign-in refusal and never tries again by itself', async () => {
    const refusal = { kind: 'authentication', detail: 'Not accepted' } as const;
    connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    (mockConnections.hold as jest.Mock).mockImplementation(async () => { throw new HostProblem(refusal); });
    jest.useFakeTimers();
    await mount();
    expect(statusTexts()).toEqual(['Sign-in refused · Edit Host']);
    await act(async () => { jest.advanceTimersByTime(90000); });
    expect(mockConnections.hold).toHaveBeenCalledTimes(1);
    await act(async () => { title().props.onPress(); });
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/host-form', params: { id: 'host' } });
  });

  describe('the Touch hold', () => {
    const live = { kind: 'live', build: 'muxify 1', protocol: 1 } as const;
    const fakeTimers = () => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    /** A card of a Topic In Play, by its own id, so a push can reorder or rename it. */
    const card = (id: string, label: string, note: string | null = null, mark: string | null = null) => ({
      kind: 'topic', mark, sessions: [`$${id}`], topic: { id, label, note, state: 'live', tags: [] },
    });
    /** A snapshot of these cards, in this order. */
    const board = (...cards: ReturnType<typeof card>[]) => ({
      no_topic: [],
      pinned: [],
      sessions: cards.map((each) => ({
        activity: 1763100000, id: each.sessions[0], mark: null, name: each.topic.id, topic: each.topic.id,
        windows: [{ active: true, id: `@${each.topic.id}`, index: 0, mark: null, name: 'shell' }],
      })),
      sidebar: { sessions: true, topics: true },
      tags: [],
      unpinned: { below: [], kind: 'bench_line', above: cards },
    });
    /** The marks that the rows draw, in order. */
    const marks = () => shownRoot().findAllByType('Mark' as never).map((node) => node.props.mark);
    const ship = card('ship', 'Ship');
    const docs = card('docs', 'Docs');
    const fix = card('fix', 'Fix');
    const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
    /** A finger lands on or lifts from the list: React Native's touch events on the view around it. */
    const fingers = (count: number) => {
      const list = renderer.root.findAll((node) => typeof node.props.onTouchStart === 'function')[0]!;
      act(() => { list.props.onTouchStart({ nativeEvent: { touches: Array.from({ length: count }) } }); });
    };
    const lift = () => {
      const list = renderer.root.findAll((node) => typeof node.props.onTouchEnd === 'function')[0]!;
      act(() => { list.props.onTouchEnd({ nativeEvent: { touches: [] } }); });
    };
    const scrollPhase = (phase: string) => {
      const scroll = renderer.root.findAll((node) => (node.props.modifiers ?? []).some((modifier: { name: string }) => modifier.name === 'onScrollPhaseChange'))[0]!;
      const modifier = scroll.props.modifiers.find((each: { name: string }) => each.name === 'onScrollPhaseChange');
      act(() => { modifier.value(phase); });
    };
    const appStates: ((state: string) => void)[] = [];
    beforeEach(() => {
      appStates.length = 0;
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_, handler) => {
        appStates.push(handler as (state: string) => void);
        return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
      });
    });
    afterEach(() => jest.restoreAllMocks());
    const started = async (...cards: ReturnType<typeof card>[]) => {
      const server = connect(live);
      fakeTimers();
      await mount();
      await server.push(board(...cards));
      return server;
    };

    it('keeps the order under a finger, draws the newest content at once, and moves the rows when the finger lifts', async () => {
      const server = await started(ship, docs);
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);

      fingers(1);
      await server.push(board(docs, card('ship', 'Ship', null, 'unread')));
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      expect(marks()).toEqual(['unread']);
      await server.push(board(docs, card('ship', 'Ship', null, 'unread'), fix));
      await advance(3000);
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);

      lift();
      expect(topics()).toEqual(['Topic Docs', 'Topic Ship', 'Topic Fix']);
    });

    const geometryOf = (node: { props: { modifiers?: { name: string; value?: unknown }[] }; type: unknown }) =>
      typeof node.type === 'string' ? undefined : node.props.modifiers?.find((modifier) => modifier.name === 'onGeometryChange');
    /** The scroll view tells its frame: 100 pt tall, from the top. */
    const listAppears = () => act(() => {
      for (const node of renderer.root.findAll((each) => geometryOf(each) !== undefined && !each.props.modifiers.some((modifier: { name: string }) => modifier.name === 'id'))) {
        (geometryOf(node)!.value as (frame: unknown) => void)({ x: 0, y: 0, width: 300, height: 100 });
      }
    });
    /** While the hold asks, each row that the list drew tells where it is: rows whose id matches `onScreen` are in view, the others are far below it. */
    const rowsAnswer = async (onScreen: RegExp) => {
      await act(async () => {
        for (const node of renderer.root.findAll((each) => geometryOf(each) !== undefined && each.props.modifiers.some((modifier: { name: string }) => modifier.name === 'id'))) {
          const id = node.props.modifiers.find((modifier: { name: string }) => modifier.name === 'id').value as string;
          (geometryOf(node)!.value as (frame: unknown) => void)({ x: 0, y: onScreen.test(id) ? 10 : 5000, width: 300, height: 20 });
        }
        jest.advanceTimersByTime(QUIET_MS);
      });
    };

    describe('the order wait (ADR 0083)', () => {
      const SHOW_ONE = 'Show 1 change from Dev Host';
      it('keeps a reorder of the rows on screen in the Waiting changes menu until Show, and draws the marks at once', async () => {
        const server = await started(ship, docs);
        await listAppears();
        await server.push(board(docs, ship));
        await rowsAnswer(/ship|docs/);
        await advance(10 * CAP_MS);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        expect(statusItem(SHOW_ONE)).toBeDefined();
        // The count is the button's badge, and no row says it (ADR 0088).
        expect(toolbarBadge(renderer, 'Waiting changes')).toBe('1');
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        await server.push(board(docs, card('ship', 'Ship', null, 'unread')));
        expect(marks()).toEqual(['unread']);

        await act(async () => { statusItem(SHOW_ONE)!.props.onPress(); });
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
        expect(statusItem(SHOW_ONE)).toBeUndefined();
        expect(toolbarBadge(renderer, 'Waiting changes')).toBeUndefined();
      });

      it('keeps a reorder behind Show after a new subscription that no line on the strip showed', async () => {
        const server = await started(ship, docs);
        await listAppears();
        // The Connection restarts and is live again before a line says so: the next push is no refresh the user saw.
        await act(async () => { server.become({ kind: 'starting' }); });
        await act(async () => { server.become(live); });
        await server.push(board(ship, docs));
        await server.push(board(docs, ship));
        await rowsAnswer(/ship|docs/);
        await advance(10 * CAP_MS);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        expect(statusItem(SHOW_ONE)).toBeDefined();
      });

      it('keeps a reorder behind Show after a return that said only "Updating…", which no card showed', async () => {
        const server = await started(ship, docs);
        await listAppears();
        await act(async () => { feed.pause(); jest.advanceTimersByTime(120_000); feed.resume(); });
        await act(async () => { jest.advanceTimersByTime(1_000); });
        await rowsSettle();
        expect(statusTexts().some((text) => text.endsWith('Updating…'))).toBe(true);
        await act(async () => { feed.refresh(); });
        await server.push(board(docs, ship));
        await rowsAnswer(/ship|docs/);
        await advance(10 * CAP_MS);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        expect(statusItem(SHOW_ONE)).toBeDefined();
      });

      it('opens a card at once while the Host has a Host Problem: the Attach is the test of the connection', async () => {
        await started(ship, docs);
        await listAppears();
        await act(async () => { setProblem({ kind: 'host-unreachable', detail: 'Connection refused' }); });
        expect(statusTexts()).toEqual([PROBLEM_ITEM]);

        await act(async () => { button('Topic Docs').props.onPress(); });

        expect(mockOpenTopic).toHaveBeenCalledTimes(1);
        expect(mockConnections.hold).toHaveBeenCalledTimes(1);
      });

      it('applies the waiting changes, and opens nothing, on a tap on a card that the Host removed', async () => {
        const server = await started(ship, docs);
        await listAppears();
        await server.push(board(docs));
        await rowsAnswer(/ship|docs/);
        await advance(10 * CAP_MS);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        expect(statusItem(SHOW_ONE)).toBeDefined();

        await act(async () => { button('Topic Ship').props.onPress(); });
        expect(mockOpenTopic).not.toHaveBeenCalled();
        expect(topics()).toEqual(['Topic Docs']);
        expect(statusItem(SHOW_ONE)).toBeUndefined();

        await act(async () => { button('Topic Docs').props.onPress(); });
        expect(mockOpenTopic).toHaveBeenCalledTimes(1);
      });

      it('applies a reorder that moves no row on screen, after the settle time, and a card added after the last row', async () => {
        const server = await started(ship, docs, fix);
        await listAppears();
        await server.push(board(ship, fix, docs));
        await rowsAnswer(/ship/);
        await rowsSettle();
        expect(topics()).toEqual(['Topic Ship', 'Topic Fix', 'Topic Docs']);
        expect(texts().some((text) => typeof text === 'string' && text.includes('change'))).toBe(false);
      });
    });

    it('keeps a row that the newest Listing dropped, with its last content, and a new row out, until the finger lifts', async () => {
      const server = await started(ship, docs);
      fingers(1);
      await server.push(board(card('ship', 'Ship', null, 'done'), fix));
      await advance(3000);
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      expect(marks()).toEqual(['done']);

      lift();
      expect(topics()).toEqual(['Topic Ship', 'Topic Fix']);
    });

    it('does not move a row for a touch that began while the move waited, nor less than 0.5 s after the move arrived', async () => {
      const server = await started(ship, docs);
      await server.push(board(docs, ship));
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      await advance(SETTLE_MS - 100);
      fingers(1);
      await advance(SETTLE_MS);
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      lift();
      expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
    });

    it('keeps the rows while the list still slides after the finger lifts', async () => {
      const server = await started(ship, docs);
      scrollPhase('interacting');
      await server.push(board(docs, ship));
      lift();
      scrollPhase('decelerating');
      await advance(SETTLE_MS);
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);

      scrollPhase('idle');
      expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
    });

    it('draws a push that drops a row 0.5 s after it arrives, and a mark at once', async () => {
      const server = await started(ship, docs);
      await server.push(board(ship));
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      await advance(SETTLE_MS - 1);
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      await advance(1);
      expect(topics()).toEqual(['Topic Ship']);

      await server.push(board(card('ship', 'Ship', null, 'blocked')));
      expect(marks()).toEqual(['blocked']);
      expect(topics()).toEqual(['Topic Ship']);
    });

    it('takes a rename as a move, because a longer name can wrap: it shows 0.5 s after it arrives', async () => {
      const server = await started(ship, docs);
      await server.push(board(card('ship', 'Ship the long name that wraps', null, 'unread'), docs));
      expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      // A mark on a row whose height also changes waits with that row.
      expect(marks()).toEqual([]);
      await advance(SETTLE_MS);
      expect(marks()).toEqual(['unread']);
      expect(topics()).toEqual(['Topic Ship the long name that wraps', 'Topic Docs']);
    });

    it('takes a note that comes as a move: the row grows, so it shows with the order', async () => {
      const server = await started(ship, docs);
      await server.push(board(card('ship', 'Ship', 'Ready for QA'), docs));
      expect(texts()).not.toContain('Ready for QA');
      await advance(SETTLE_MS);
      expect(texts()).toContain('Ready for QA');
    });

    it('draws a mark every 200 ms at once, and the reorder 0.5 s after it, not after the marks', async () => {
      const server = await started(ship, docs);
      await server.push(board(docs, ship));
      for (const mark of ['unread', 'done']) {
        await advance(200);
        await server.push(board(docs, card('ship', 'Ship', null, mark)));
        expect(marks()).toEqual([mark]);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      }
      await advance(100);
      expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
    });

    it('shows the order of a Host that keeps moving rows by 2 s after the first of them', async () => {
      const server = await started(ship, docs, fix);
      const orders = [[docs, fix, ship], [fix, ship, docs], [docs, ship, fix], [fix, docs, ship]];
      for (let at = 0; at < 6; at += 1) {
        await server.push(board(...orders[at % 4]!));
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs', 'Topic Fix']);
        await advance(300);
      }
      await server.push(board(...orders[2]!));
      await advance(200);
      expect(topics()).toEqual(['Topic Docs', 'Topic Ship', 'Topic Fix']);
    });

    describe("after the user's own write", () => {
      // The Host Server sends the events of a write before its answer (HostServer.swift, `run` reads again, then finishes the request).
      const writeRuns = () => {
        let answer!: (end: { kind: string }) => void;
        mockSend.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        return (end: { kind: string }) => act(async () => { answer(end); });
      };

      it('holds the Listing that comes while the write runs, and shows it at the answer of a write that is done', async () => {
        const server = await started(ship, docs);
        const answer = writeRuns();
        await act(async () => { button('Bench').props.onPress(); });
        await server.push(board(docs, ship));
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);

        await answer({ kind: 'changed' });
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
      });

      it('shows at once the Listing that comes right after the answer, the write\'s own result', async () => {
        const server = await started(ship, docs);
        const answer = writeRuns();
        await act(async () => { button('Bench').props.onPress(); });
        await server.push(board(docs, ship));
        await answer({ kind: 'changed' });

        await server.push(board(ship, docs));
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      });

      it('holds the Listing that comes long after the answer, as any other', async () => {
        const server = await started(ship, docs);
        const answer = writeRuns();
        await act(async () => { button('Bench').props.onPress(); });
        await server.push(board(docs, ship));
        await answer({ kind: 'changed' });
        await advance(OWN_PUSH_MS);

        await server.push(board(ship, docs));
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
        await advance(SETTLE_MS);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      });

      it('holds the result at the answer while a finger is down, and shows it at the lift', async () => {
        const server = await started(ship, docs);
        const answer = writeRuns();
        await act(async () => { button('Bench').props.onPress(); });
        fingers(1);
        await server.push(board(docs, ship));
        await answer({ kind: 'changed' });
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);

        fingers(0);
        await advance(SETTLE_MS);
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
      });

      it('shows nothing at the answer of a write that failed', async () => {
        const server = await started(ship, docs);
        const answer = writeRuns();
        await act(async () => { button('Bench').props.onPress(); });
        await server.push(board(docs, ship));
        await answer({ kind: 'failed' });
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
      });
    });

    describe('a touch that never ends', () => {
      it('lets go of a slide that sends no scroll phase event for 3 s', async () => {
        const server = await started(ship, docs);
        scrollPhase('decelerating');
        await server.push(board(docs, ship));
        await advance(SLIDE_MS - 1);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        await advance(1);
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
      });

      it('lets go of every finger when the app leaves the foreground', async () => {
        const server = await started(ship, docs);
        fingers(1);
        scrollPhase('interacting');
        await server.push(board(docs, ship));
        await advance(3000);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        act(() => { for (const handler of appStates) handler('background'); });
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
      });

      it('lets go of every finger when Home loses focus', async () => {
        const server = await started(ship, docs);
        fingers(1);
        await server.push(board(docs, ship));
        await advance(3000);
        expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
        await focus(false);
        await focus(true);
        expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);
      });

      it('sees the touch on a view that stays while the tab swipe changes the tab, so its end is not dropped', async () => {
        await started(ship, docs);
        const list = renderer.root.findAll((node) => typeof node.props.onTouchEnd === 'function')[0]!;
        expect(list.findAllByType(TabSwipe)).toHaveLength(1);
      });
    });
  });

  it('holds its Connection while focused, draws each pushed snapshot, and reads nothing on focus', async () => {
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    jest.useFakeTimers();
    await mount();
    await waitShows();

    expect(mockConnections.hold).toHaveBeenCalledWith(expect.objectContaining({ id: 'host' }), expect.anything());
    expect(server.subscriptions).toEqual([{ snapshot: {} }]);
    expect(texts().some((text) => text.includes('Dev Host'))).toBe(false);

    await server.push(snapshotItem('Ship'));
    expect(topics()).toEqual(['Topic Ship']);

    // Made on the Host, with no focus and no read.
    await server.push(snapshotItem('Ship', 'Docs'));
    expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
    await waitShows();
    expect(texts()).not.toContain('Reading…');

    await focus(false);
    expect(mockRelease).toHaveBeenCalledTimes(1);
    await focus(true);

    expect(read).not.toHaveBeenCalled();
    expect(mockConnections.hold).toHaveBeenCalledTimes(2);
  });

  it('reads nothing after a card write or on a Move start: the push brings the change', async () => {
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    await server.push(snapshotItem('Ship', 'Docs'));

    await writeThenPush(() => button('Bench').props.onPress(), () => server.push(snapshotItem('Docs', 'Ship')));
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ id: 'host' }), T0, { kind: 'action', action: 'bench' }, expect.any(Function), false);
    expect(topics()).toEqual(['Topic Docs', 'Topic Ship']);

    await act(async () => { button('Move…').props.onPress(); });
    expect(read).not.toHaveBeenCalled();
  });

  it("offers Pin, Unpin and Forget in a card's menu, sends each as a card write, and shows the pushed result", async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    await server.push(snapshotItem('Ship', 'Docs'));
    expect(labels()).toEqual(expect.arrayContaining(['Pin', 'Settle…', 'Forget…']));
    expect(labels()).not.toContain('Unpin');

    const pinned = snapshotItem('Ship', 'Docs');
    const [ship, ...rest] = pinned.unpinned.above;
    await writeThenPush(() => button('Pin').props.onPress(), () => server.push({ ...pinned, pinned: [ship], unpinned: { ...pinned.unpinned, above: rest } }));
    expect(mockSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), T0, { kind: 'action', action: 'pin' }, expect.any(Function), false);
    expect(labels()).toEqual(expect.arrayContaining(['Unpin', 'Pin']));

    await act(async () => { button('Unpin').props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), T0, { kind: 'action', action: 'unpin' }, expect.any(Function), false);
    await act(async () => {});

    await act(async () => { button('Forget…').props.onPress(); });
    const [title, message, buttons] = alert.mock.calls[0]!;
    expect(title).toBe('Forget Ship?');
    expect(message).toContain('Its Worktrees stay in both cases.');
    expect((buttons as AlertButton[]).map((choice) => choice.text)).toEqual(['Forget', 'Forget and Stop Sessions', 'Cancel']);
    await writeThenPush(() => (buttons as AlertButton[])[1]!.onPress!(), () => server.push(snapshotItem('Docs')));
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }), 't0', 'forget-stopping-sessions', expect.any(Function));
    expect(topics()).toEqual(['Topic Docs']);
  });

  it("offers New Window in… in place of Add a Session… on a Host that declares topic-windows, and opens it on the Topic's folders", async () => {
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1, topicWindows: true });
    await mount();
    await server.push(snapshotItem('Ship'));

    expect(labels()).not.toContain('Add a Session…');
    await act(async () => { button('New Window in…').props.onPress(); });
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/topic-add-session',
      params: { hostId: 'host', topicId: 't0', newWindow: '1', seed: expect.stringContaining('"id":"t0"') },
    });
  });

  it("opens Edit Topic and Add a Session from a Topic card's menu, and offers Mark as Unread on a working card", async () => {
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    const item = snapshotItem('Ship');
    const [card] = item.unpinned.above;
    await server.push({
      ...item,
      unpinned: { ...item.unpinned, above: [{ ...card!, mark: 'working', topic: { ...card!.topic, note: 'Repro first' } }] },
    });

    await act(async () => { button('Edit Topic…').props.onPress(); });
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/topic-edit',
      params: { hostId: 'host', topicId: 't0', topic: JSON.stringify({ title: 'Ship', note: 'Repro first' }) },
    });

    await act(async () => { button('Add a Session…').props.onPress(); });
    expect(mockRouter.push).toHaveBeenLastCalledWith({
      pathname: '/topic-add-session',
      params: { hostId: 'host', topicId: 't0', seed: expect.stringContaining('"id":"t0"') },
    });

    await act(async () => { button('Mark as Unread').props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), T0, { kind: 'action', action: 'mark-unread' }, expect.any(Function), false);
  });

  it('draws the Board Sessions of the board fixture at their places, with the menu of each, and writes to the card', async () => {
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    await server.push(boardFixtureItem());

    expect(rowLabels()).toEqual([
      'Move…', 'Unpin', 'Mark as Unread', 'Rename Session…', 'Move to Topic…', 'Kill Session…', 'Session docs',
      'Reopen', 'Start Fresh', 'Move…', 'Unpin', 'Session logs',
      'Reopen', 'Start Fresh', 'Bench', 'Move…', 'Pin', 'Session scratch',
      'Reopen', 'Start Fresh', 'Bench', 'Move…', 'Pin', 'Session notes',
    ]);
    expect(texts().filter((text) => text === 'Dormant')).toHaveLength(3);

    await act(async () => { labelled('Bench')[1]!.props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }), { kind: 'dormant-session', id: 's1' }, { kind: 'action', action: 'bench' }, expect.any(Function), false);
    await act(async () => { labelled('Unpin')[0]!.props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }), { kind: 'live-session', session: '$6' }, { kind: 'action', action: 'unpin' }, expect.any(Function), false);
    await act(async () => { button('Mark as Unread').props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }), { kind: 'live-session', session: '$6' }, { kind: 'action', action: 'mark-unread' }, expect.any(Function), false);
    await act(async () => { labelled('Reopen')[0]!.props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }), { kind: 'dormant-session', id: 's4' }, { kind: 'wake', wake: 'reopen' }, expect.any(Function), false);

    await act(async () => { button('Rename Session…').props.onPress(); });
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/rename', params: { hostId: 'host', kind: 'session', id: '$6', name: 'docs' } });
    await act(async () => { button('Move to Topic…').props.onPress(); });
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/move-to-topic', params: { hostId: 'host', session: '$6', name: 'docs' } });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await act(async () => { button('Kill Session…').props.onPress(); });
    const [title, , buttons] = alert.mock.calls[0]!;
    expect(title).toBe('Kill docs?');
    await act(async () => { (buttons as AlertButton[])[0]!.onPress!(); });
    expect(mockTmuxSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'kill-session', session: '$6' }, expect.any(Function));
  });

  it('moves the attached Board Session into the closed No Topic row once a Bench write takes its card off the Board', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    mockAttached = 'docs';
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    const item = boardFixtureItem();
    await server.push(item);
    expect(labels()).toContain('Session docs');

    // The Host's push after the Bench: no card for the Session, which runs in No Topic.
    const docs = item.sessions.find((session: { name: string }) => session.name === 'docs')!;
    const without = (cards: { kind: string; sessions?: string[] }[]) => cards.filter((card) => !(card.kind === 'session' && card.sessions?.[0] === docs.id));
    await server.push({
      ...item,
      no_topic: [docs.id],
      pinned: without(item.pinned),
      sessions: item.sessions.map((session: { id: string }) => (session.id === docs.id ? { ...session, topic: null } : session)),
      unpinned: { ...item.unpinned, above: without(item.unpinned.above) },
    });
    await rowsSettle();
    // No row stands for the Attach: the Session is in the No Topic row, which is closed.
    expect(labels()).not.toContain('Session docs');
    expect(labels().at(-1)).toBe('No Topic');
  });

  it('moves a Board Session card: it moves above the other card above the line, moves below a Benched card and goes to the Bench from the Bench row', async () => {
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    await server.push(boardFixtureItem([benched('Fix')]));

    await act(async () => { labelled('Move…')[3]!.props.onPress(); });
    await act(async () => { button('Move above scratch').props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }),
      { kind: 'dormant-session', id: 's1' },
      { kind: 'drop', drop: { side: 'before', anchor: { kind: 'dormant-session', id: 's2' } } },
      expect.any(Function), false,
    );

    await act(async () => { labelled('Move…')[3]!.props.onPress(); });
    await act(async () => { button('Move below Fix').props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }),
      { kind: 'dormant-session', id: 's1' },
      { kind: 'drop', drop: { side: 'after', anchor: { kind: 'topic', id: 'tFix' } } },
      expect.any(Function), false,
    );

    await act(async () => { labelled('Move…')[3]!.props.onPress(); });
    await act(async () => { button('Bench notes').props.onPress(); });
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'host' }), { kind: 'dormant-session', id: 's1' }, { kind: 'action', action: 'bench' }, expect.any(Function), false);
  });

  it('keeps the order of the Sessions while the Listing changes their activity, and shows at once what a Session Action changed', async () => {
    mockSettings = { homeTab: 'sessions' };
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    const item = snapshotItem('Ship');
    const ship = { ...item.sessions[0]!, activity: 50 };
    const scratch = (activity: number) => ({ ...item.sessions[0]!, id: '$9', name: 'scratch', topic: null, activity });
    const listing = (activity: number, ...rest: object[]) => ({ ...item, no_topic: ['$9'], sessions: [ship, scratch(activity)], ...rest[0] });
    await server.push(listing(10));
    await rowsSettle();
    const sessionRows = () => labels().filter((label) => label.startsWith('Session '));
    expect(sessionRows()).toEqual(['Session ship', 'Session scratch']);

    // scratch is now the busier Session, and the order stays; the Unbench it was given shows at once, as its own write.
    await act(async () => { button('Unbench').props.onPress(); });
    const card = { kind: 'session', mark: null, sessions: ['$9'] };
    await server.push(listing(99, { no_topic: [], unpinned: { ...item.unpinned, above: [...item.unpinned.above, card] } }));
    expect(sessionRows()).toEqual(['Session ship', 'Session scratch']);
    expect(labels()).toContain('Bench');
  });

  it('offers the Session Actions on the Sessions tab and Mark All as Read in Options, sends each as a Host Write, and shows the pushed result', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSettings = { homeTab: 'sessions' };
    // A Session Action is the user's own write: the Listing that follows its answer shows at once (ADR 0083).
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    // The activity puts ship above scratch, and keeps it there.
    const withScratch = (ship: string) => {
      const item = snapshotItem('Ship');
      return {
        ...item,
        no_topic: ['$9'],
        sessions: [{ ...item.sessions[0]!, name: ship, activity: 50 }, { ...item.sessions[0]!, id: '$9', name: 'scratch', topic: null, activity: 10 }],
      };
    };
    await server.push(withScratch('ship'));
    await rowsSettle();
    // Remove from Topic for the Session in a Topic, Unbench for the one in No Topic.
    expect(rowLabels()).toEqual([
      'Rename Session…', 'Move to Topic…', 'Remove from Topic', 'Kill Session…', 'Session ship',
      'Rename Session…', 'Move to Topic…', 'Unbench', 'Kill Session…', 'Session scratch',
    ]);
    await act(async () => { button('Unbench').props.onPress(); });
    expect(mockTmuxSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'unbench', session: '$9' }, expect.any(Function));

    // The Host's push after the Unbench: scratch is a Board Session, so its menu Benches it.
    const card = { kind: 'session', mark: null, sessions: ['$9'] };
    const unbenched = withScratch('ship');
    await server.push({ ...unbenched, no_topic: [], unpinned: { ...unbenched.unpinned, above: [...unbenched.unpinned.above, card] } });
    await rowsSettle();
    expect(labels().slice(-5)).toEqual(['Rename Session…', 'Move to Topic…', 'Bench', 'Kill Session…', 'Session scratch']);
    await act(async () => { button('Bench').props.onPress(); });
    expect(mockTmuxSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'bench', session: '$9' }, expect.any(Function));
    // A Pinned Board Session has no Bench: the user Unpins it first.
    await server.push({ ...unbenched, no_topic: [], pinned: [card] });
    await rowsSettle();
    expect(labels().slice(-4)).toEqual(['Rename Session…', 'Move to Topic…', 'Kill Session…', 'Session scratch']);
    await server.push(withScratch('ship'));

    await act(async () => { button('Remove from Topic').props.onPress(); });
    expect(mockTmuxSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'remove-from-topic', session: '$0' }, expect.any(Function));

    await act(async () => { labelled('Rename Session…')[0]!.props.onPress(); });
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/rename', params: { hostId: 'host', kind: 'session', id: '$0', name: 'ship' } });
    await server.push(withScratch('web'));
    await rowsSettle();
    expect(labels()).toContain('Session web');

    mockTmuxSend.mockClear();
    await act(async () => { labelled('Kill Session…')[1]!.props.onPress(); });
    expect(mockTmuxSend).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls[0]!;
    expect(title).toBe('Kill scratch?');
    expect((buttons as AlertButton[]).map((choice) => choice.text)).toEqual(['Kill Session', 'Cancel']);
    await act(async () => { (buttons as AlertButton[])[0]!.onPress!(); });
    expect(mockTmuxSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'kill-session', session: '$9' }, expect.any(Function));
    const stopped = withScratch('web');
    await server.push({ ...stopped, no_topic: [], sessions: [stopped.sessions[0]] });
    await rowsSettle();
    expect(labels()).not.toContain('Session scratch');

    // Mark All as Read is in the Host's submenu of Home's ⋯.
    await act(async () => { toolbarMenuActions(renderer).get('Mark All as Read')!.props.onPress(); });
    expect(mockTmuxSend).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'host' }), { kind: 'mark-all-read' }, expect.any(Function));
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps the last Listing on screen, with no spinner, while a new Connection waits for its first push', async () => {
    const first = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    await first.push(snapshotItem('Ship'));

    await act(async () => { first.become({ kind: 'closed' }); });
    expect(mockConnections.hold).toHaveBeenCalledTimes(2);
    let second!: ReturnType<typeof connect>;
    await act(async () => { second = connect({ kind: 'starting' }); });

    expect(topics()).toEqual(['Topic Ship']);
    expect(texts()).not.toContain('Reading…');
    await act(async () => { second.become({ kind: 'live', build: 'muxify 1', protocol: 1 }); });
    await second.push(snapshotItem('Ship', 'Docs'));
    expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
  });
});

describe('a Host on Home after a return from the background', () => {
  const LIVE = { kind: 'live', build: 'muxify 1', protocol: 1 } as const;
  const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
  /** The Connections, as the app goes away for `ms` and comes back: the Host Server has not been asked yet. */
  const away = (ms: number) => act(async () => {
    feed.pause();
    jest.advanceTimersByTime(ms);
    feed.resume();
  });
  /** The Host Server answered the return's ping: the Connections read the Listing again. */
  const answered = () => act(async () => { feed.refresh(); });
  const updating = () => statusTexts().some((text) => text.endsWith('Updating…'));

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('says nothing after 10 s away, however slow the answer', async () => {
    const server = connect(LIVE);
    await mount();
    await server.push(snapshotItem('Ship'));

    await away(10_000);
    await wait(5_000);
    expect(updating()).toBe(false);
    await answered();
    await server.push(snapshotItem('Ship'));

    expect(updating()).toBe(false);
  });

  it('says nothing after 2 min away when the Host Server answers at once', async () => {
    const server = connect(LIVE);
    await mount();
    await server.push(snapshotItem('Ship'));

    await act(async () => { feed.pause(); });
    await wait(120_000);
    // Timers that fire as the app wakes, before it hears it is active, say nothing either.
    expect(updating()).toBe(false);
    await act(async () => { feed.resume(); });
    expect(updating()).toBe(false);
    await wait(300);
    await answered();
    expect(updating()).toBe(false);
    await wait(300);
    await server.push(snapshotItem('Ship', 'Docs'));

    expect(updating()).toBe(false);
    expect(topics()).toEqual(['Topic Ship', 'Topic Docs']);
  });

  // The Freshness waits 1 s for a quick answer, then the Wait Banner waits its own 0.5 s (ADR 0060, D7).
  it('says "Updating…" from 1 s after a return from 2 min away until the first push of the new subscription', async () => {
    const server = connect(LIVE);
    await mount();
    // An hour with no change on the Mac: the list stays the Host's.
    await server.push(snapshotItem('Ship'));
    await wait(3_600_000);
    expect(updating()).toBe(false);

    await away(120_000);
    await wait(999);
    expect(updating()).toBe(false);
    await wait(1);
    await rowsSettle();
    expect(updating()).toBe(true);
    expect(noticeLabels(renderer)).toEqual([]);

    // A push the old subscription held over the background proves nothing.
    await server.pushOn(0, snapshotItem('Ship', 'Old'));
    expect(updating()).toBe(true);
    await wait(5_000);
    await answered();
    expect(updating()).toBe(true);
    expect(topics()).toEqual(['Topic Ship', 'Topic Old']);

    // The same rows again: the hold delays no row, so the Banner's 200 ms slide is all there is to wait for.
    await server.push(snapshotItem('Ship', 'Old'));
    await wait(250);
    await rowsSettle();
    expect(updating()).toBe(false);
    expect(topics()).toEqual(['Topic Ship', 'Topic Old']);

    // A push that moves rows shows them SETTLE_MS after it arrives.
    await server.push(snapshotItem('Docs'));
    expect(topics()).toEqual(['Topic Ship', 'Topic Old']);
    await wait(SETTLE_MS);
    expect(topics()).toEqual(['Topic Docs']);
  });

  it('says how long ago it last knew the list when it cannot update it after 2 hr away, not how old the last push is', async () => {
    const server = connect(LIVE);
    await mount();
    await server.push(snapshotItem('Ship'));
    await wait(3_600_000);

    await away(2 * 3_600_000);
    // The Host Server did not answer the ping: the Connections drop the link, and the next dial fails.
    (mockConnections.hold as jest.Mock).mockImplementationOnce(async () => { throw new Error('Network is unreachable'); });
    await act(async () => { server.become({ kind: 'closed' }); });
    await rowsSettle();

    expect(statusTexts()).toEqual(['Dev Host · Not updated · 2 hr ago · Try again']);
    expect(topics()).toEqual(['Topic Ship']);
    // The old list still works under the title.
    expect(renderer.root.findAllByProps({ testID: 'notice-dimmed' })).toEqual([]);
    expect(labels()).toContain('Try Dev Host again');
  });
});

describe('Sessions only', () => {
  it('shows the Sessions tab from tmux, says why there are no Topics, and hides the Topic Actions, Go to and New Topic', async () => {
    connect({ kind: 'sessions-only', reason: 'the Host Server did not answer' });
    await mount();

    expect(read).toHaveBeenCalledTimes(1);
    expect(texts()).toContain('Topics are unavailable on Dev Host: the Host Server did not answer');
    // Home's view is Board, and a Host with no Topics shows its Sessions in it all the same.
    expect(mockSettings.homeTab).toBeUndefined();
    // The header's ⋯ has New Session only: no New Topic and no Mark All as Read.
    expect(rowLabels(SESSIONS_ONLY_HEADER)).toEqual(['Session api']);
    expect(labels().filter((label) => ['Pin', 'Unpin', 'Forget…'].includes(label))).toEqual([]);
    expect(labels().filter((label) => label.endsWith('Session…') || label === 'Remove from Topic')).toEqual([]);

    expect([...toolbarMenuActions(renderer).keys()]).toEqual(['New Topic', 'New Session at a folder', 'New Session', 'Hide']);
    toolbarMenuActions(renderer).get('New Session')!.props.onPress();
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/session-form', params: { hostId: 'host' } });
  });

  it('keeps Topics when a live Host Server keeps stopping', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    const server = connect({ kind: 'live', build: 'muxify 1', protocol: 1 });
    await mount();
    await server.push(snapshotItem('Ship'));

    await act(async () => { server.become({ kind: 'sessions-only', reason: 'the Host Server stopped 3 times in a minute (boom)' }); });
    await rowsSettle();

    expect(topics()).toEqual(['Topic Ship']);
    expect(texts()).not.toContain('No Topics on this Host');
  });
});

describe('the Host CLI install', () => {
  it('says Muxify is being installed on a Host with no muxify', async () => {
    hostCli = { kind: 'running' };
    connect({ kind: 'installing' });
    jest.useFakeTimers();
    await mount();
    await waitShows();

    expect(statusTexts()).toEqual(['Dev Host · Installing Muxify…']);
    // An install is no Sessions only: the header's ⋯ has New Topic, and no Mark All as Read before the first snapshot.
    expect(rowLabels()).toEqual(['Session api']);
  });

  it('says Muxify is being installed on a Host whose muxify is too old for a Host Server, as for a new install', async () => {
    hostCli = { kind: 'running' };
    connect({ kind: 'sessions-only', reason: "the Host's muxify is too old (muxify 0)", tooOld: 'host' });
    jest.useFakeTimers();
    await mount();
    await waitShows();

    expect(statusTexts()).toEqual(['Dev Host · Installing Muxify…']);
  });

  it('keeps saying the app is too old, and nothing of an update, on a Host whose muxify is too new for the phone', async () => {
    hostCli = { kind: 'running' };
    connect({ kind: 'sessions-only', reason: "Muxify Mobile is too old for the Host's muxify (muxify 3). Update the app.", tooOld: 'phone' });
    await mount();

    expect(texts()).toContain("Topics are unavailable on Dev Host: Muxify Mobile is too old for the Host's muxify (muxify 3). Update the app.");
    expect(texts()).not.toContain('Updating Muxify on this Host…');
    expect(rowLabels(SESSIONS_ONLY_HEADER)).toEqual(['Session api']);
  });
});
