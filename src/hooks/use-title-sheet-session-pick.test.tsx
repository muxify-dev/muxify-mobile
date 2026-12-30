import React from 'react';

import { ON_PANE } from '@/domain/destinations';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TopicRow } from '@/components/host-screen-row-view';
import type { TitleSheetProps } from '@/components/title-sheet';
import { systemClock } from '@/lib/clock';
import type { TestClock } from '@/lib/test-clock';
import type { Place } from '@/storage/records';
import type { Attach, AttachState, SessionDestination } from '@/tmux/attach';

import type { AttachHolder } from '@/tmux/attach-holder';
import { sessionSwitch } from '@/tmux/session-switch';
import { useTitleSheet } from './use-title-sheet';

/**
 * A Session picked from the Title Sheet's Sessions list opens at its Session
 * Place, as a Topic picked there opens at its Topic Place. The Attach is a
 * stand-in that records the switch; the Attach's own restore is tested in
 * `attach.test.ts`, and "Choose a Session" through `useHostEntry` in
 * `use-host-entry.test.tsx`.
 */

const mockPlaceFor = jest.fn();
const mockOpenSession = jest.fn();
const mockOpenTopic = jest.fn();
let mockAttach: Attach | null = null;
const mockHolder = { current: () => mockAttach } as AttachHolder;

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ isFocused: () => true }),
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: (effect: () => (() => void) | void) => React.useEffect(() => effect(), [effect]),
  };
});
jest.mock('@/lib/clock', () => ({
  ...jest.requireActual('@/lib/clock'),
  systemClock: jest.requireActual('@/lib/test-clock').createTestClock(Date.now()),
}));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }),
  useChooserLists: () => ['sessions', 'topics'],
}));
jest.mock('@/hooks/use-host-reading', () => ({
  useHostReading: (hostId: string) => ({
    ...jest.requireActual('@/topics/last-served').useLastServed(hostId),
    topics: jest.requireActual('@/topics/host-topics').TOPICS_UNASKED,
    listing: { phase: 'answered', sessions: [{ name: 'play', windowCount: 1 }] },
    read: async () => {},
    problem: null,
  }),
}));
jest.mock('@/hooks/use-host-entry', () => ({
  useHostEntry: () => ({ openSession: mockOpenSession, openTopic: mockOpenTopic, busyCard: null, notices: [] }),
}));
jest.mock('@/tmux/attach-context', () => ({ useAttachHolder: () => mockHolder }));
jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn() }));
const MOCK_LIVE_PAGES = { sync: { onRefusal: () => () => {} } };
jest.mock('@/browser/live-pages-context', () => ({
  useLivePages: () => MOCK_LIVE_PAGES,
}));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({ listingFor: async () => null, pageRecords: () => null, subscribePageRecords: () => () => {}, load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }), placeFor: (...args: unknown[]) => mockPlaceFor(...args) }),
}));
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => ({ listing: () => null, subscribeListing: () => () => {} }),
}));

const TAB = { url: 'http://100.64.0.1:3000/', page: 'http://100.64.0.1:3000/docs', scrollY: 420, window: '@1' };
const playPlace: Place = {
  hostId: 'host', owner: { kind: 'session', session: 'play' }, session: 'play',
  window: { id: '@1', index: 1, name: 'editor' }, pane: '%3', tab: TAB, at: '2026-11-15T10:00:00.000Z',
};

/** An Attach on Session `work` with no Topic, whose switch lands on the Session asked for. */
function fakeAttach(typing: AttachState['typing'], topicAfter: AttachState['topic'] = null) {
  const switches: SessionDestination[] = [];
  let state = {
    sessionName: 'work', topic: null, typing, link: { kind: 'up' },
    topology: { windows: [], activeWindow: null, panes: [] },
    sessions: [{ name: 'work', windowCount: 1 }, { name: 'play', windowCount: 2 }],
    previews: new Map(),
  } as unknown as AttachState;
  const attach = {
    hostId: 'host',
    state: () => state,
    subscribe: () => () => {},
    showTopic: () => () => {},
    refreshTopic: () => {},
    refreshTopology: () => {},
    capturePreviews: () => {},
    switchSession: async (destination: SessionDestination) => {
      switches.push(destination);
      state = { ...state, sessionName: destination.sessionName, topic: topicAfter };
    },
  } as unknown as Attach;
  return { attach, switches };
}

let renderer: ReactTestRenderer;
const moved = jest.fn();
const shownRef: { current: TitleSheetProps | null } = { current: null };

function Screen({ attach, seenRef }: { attach: Attach; seenRef: typeof shownRef }) {
  const { sheet } = useTitleSheet({ attach, state: attach.state(), hostId: 'host', onOpenTab: () => {}, onMoved: moved, onScreen: ON_PANE });
  React.useEffect(() => { seenRef.current = sheet; });
  return null;
}

async function mount(attach: Attach) {
  mockAttach = attach;
  await act(async () => { renderer = create(<Screen attach={attach} seenRef={shownRef} />); });
}

/** A pick, and the time the sheet takes to leave before the Attach moves. */
const pick = async (session: string) => {
  await act(async () => { shownRef.current!.sessions.onSelect(session); });
  await act(async () => { (systemClock as TestClock).advance(450); });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPlaceFor.mockResolvedValue(playPlace);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  sessionSwitch(mockHolder).cancel();
  sessionSwitch(mockHolder).dismiss();
});

it('opens a Session picked from the Sessions list at its Session Place, its Tab included', async () => {
  const { attach, switches } = fakeAttach({ kind: 'open' });
  await mount(attach);

  await pick('play');

  expect(mockPlaceFor).toHaveBeenCalledWith('host', { kind: 'session', session: 'play' });
  expect(switches).toEqual([{ sessionName: 'play', topic: null, restore: playPlace }]);
  expect(moved).toHaveBeenCalledWith(TAB);
});

it('gives no Tab when the Topic held lists the Session, so the Topic stays and the Session Place does not apply', async () => {
  const { attach } = fakeAttach({ kind: 'open' }, { id: 't', view: { kind: 'loading' } } as unknown as AttachState['topic']);
  await mount(attach);

  await pick('play');

  expect(moved).toHaveBeenCalledWith(null);
});

it('moves the Attach to another Session only after the sheet has left', async () => {
  const { attach, switches } = fakeAttach({ kind: 'open' });
  await mount(attach);

  await act(async () => { shownRef.current!.sessions.onSelect('play'); });
  expect(switches).toEqual([]);

  await act(async () => { (systemClock as TestClock).advance(450); });
  expect(switches).toEqual([{ sessionName: 'play', topic: null, restore: playPlace }]);
});

it('holds input while the Title Sheet leaves and until the destination Window is selected', async () => {
  const { attach } = fakeAttach({ kind: 'open' });
  let finish!: () => void;
  attach.selectWindow = () => new Promise((resolve) => {
    finish = () => {
      Object.assign(attach.state().topology, { activeWindow: { id: '@2', index: 2 } });
      resolve('now');
    };
  });
  await mount(attach);
  const move = sessionSwitch(mockHolder);
  await act(async () => { shownRef.current!.onPick({ session: 'play', window: '@2' }); });
  const token = move.snapshot().token;
  expect(move.snapshot()).toMatchObject({ phase: 'dim', confirmed: false });
  expect(move.input({ kind: 'bytes', bytes: Uint8Array.of(97) })).toBe(true);
  await act(async () => { (systemClock as TestClock).advance(450); });
  expect(move.snapshot()).toMatchObject({ token, confirmed: false });
  await act(async () => { finish(); });
  expect(move.snapshot()).toMatchObject({ token, confirmed: true, lost: null });
});

it('cancels a delayed pick when another Attach takes its place', async () => {
  const { attach, switches } = fakeAttach({ kind: 'open' });
  await mount(attach);
  await act(async () => { shownRef.current!.sessions.onSelect('play'); });
  mockAttach = null;
  await act(async () => { (systemClock as TestClock).advance(450); });
  expect(switches).toEqual([]);
  expect(sessionSwitch(mockHolder).snapshot().phase).toBe('idle');
});

it('reads no Place for a pick of the Session held now', async () => {
  const { attach, switches } = fakeAttach({ kind: 'open' });
  await mount(attach);

  await pick('work');

  expect(mockPlaceFor).not.toHaveBeenCalled();
  expect(switches).toEqual([{ sessionName: 'work', topic: null, restore: null }]);
  expect(moved).toHaveBeenCalledWith(null);
});

it('opens a Session chosen in place of one that has ended through the Host Screen\'s opener, which restores its Place', async () => {
  const { attach, switches } = fakeAttach({ kind: 'stopped', reason: null } as unknown as AttachState['typing']);
  await mount(attach);

  await pick('play');

  expect(mockOpenSession).toHaveBeenCalledWith('play');
  expect(switches).toEqual([]);
});

it('marks the Window row picked as busy until tmux has selected it', async () => {
  const { attach } = fakeAttach({ kind: 'open' });
  let selected!: () => void;
  (attach as unknown as { selectWindow: () => Promise<void> }).selectWindow = () => new Promise((resolve) => { selected = resolve; });
  await mount(attach);

  await act(async () => { shownRef.current!.onPick({ session: null, window: '@2' }); });
  expect(shownRef.current!.isRowBusy!({ session: null, window: '@2' })).toBe(true);
  expect(shownRef.current!.isRowBusy!({ session: null, window: '@1' })).toBe(false);

  await act(async () => { selected(); });
  expect(shownRef.current!.isRowBusy!({ session: null, window: '@2' })).toBe(false);
});

it('moves to the newest Session when a previous Place read is still pending', async () => {
  const { attach, switches } = fakeAttach({ kind: 'open' });
  await mount(attach);
  let finish!: (place: Place) => void;
  mockPlaceFor.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await pick('play');
  mockPlaceFor.mockResolvedValueOnce(null);
  await pick('notes');
  await act(async () => { finish(playPlace); });
  expect(switches.map((next) => next.sessionName)).toEqual(['notes']);
  expect(moved.mock.calls).toEqual([[null]]);
});

it('waits on the same Attach and runs only the last Session pick on reconnect', async () => {
  const { attach, switches } = fakeAttach({ kind: 'waiting', for: 'reconnecting' });
  const listeners = new Set<(state: AttachState) => void>();
  attach.subscribe = (notify) => { listeners.add(notify); notify(attach.state()); return () => { listeners.delete(notify); }; };
  mockPlaceFor.mockResolvedValue(null);
  await mount(attach);
  await pick('play');
  expect(shownRef.current!.sessions.cards.find((card) => card.id === 'play')?.waiting).toBe(true);
  const tappedAt = systemClock.now();
  await pick('notes');
  await act(async () => { (systemClock as TestClock).advance(9_000); });
  expect(sessionSwitch(mockHolder).snapshot().phase).toBe('idle');
  expect(switches).toEqual([]);
  await act(async () => {
    attach.state().typing = { kind: 'open' };
    listeners.forEach((notify) => notify(attach.state()));
  });
  expect(sessionSwitch(mockHolder).snapshot().since).toBe(tappedAt);
  await act(async () => { (systemClock as TestClock).advance(450); });
  expect(switches.map((next) => next.sessionName)).toEqual(['notes']);
  expect(moved.mock.calls).toEqual([[null]]);
});

it('drops the waiting switch and its held keys when the screen leaves', async () => {
  const { attach, switches } = fakeAttach({ kind: 'waiting', for: 'reconnecting' });
  await mount(attach);
  await pick('play');
  await act(async () => renderer.unmount());
  expect(sessionSwitch(mockHolder).snapshot().phase).toBe('idle');
  expect(switches).toEqual([]);
});

it('cancels the pick when the waiting row is tapped again', async () => {
  const { attach, switches } = fakeAttach({ kind: 'waiting', for: 'restoring' });
  const unsubscribe = jest.fn();
  attach.subscribe = () => unsubscribe;
  await mount(attach);
  await pick('play');
  await pick('play');
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(shownRef.current!.sessions.cards.some((card) => card.waiting)).toBe(false);
  expect(switches).toEqual([]);
});

it('cancels a waiting Topic before the link returns', async () => {
  const { attach } = fakeAttach({ kind: 'waiting', for: 'restoring' });
  await mount(attach);
  const row = { seed: { id: 'ship', label: 'Ship', state: 'live', sessions: [{ name: 'play' }] } } as TopicRow;
  await act(async () => { shownRef.current!.topics!.onOpenTopic(row); });
  expect(shownRef.current!.topics!.waitingTopic).toBe('ship');
  await act(async () => { shownRef.current!.topics!.onOpenTopic(row); });
  expect(shownRef.current!.topics!.waitingTopic).toBeUndefined();
  await act(async () => { (systemClock as TestClock).advance(450); });
  expect(mockOpenTopic).not.toHaveBeenCalled();
});
