import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NoticeLayer } from '@/components/notice-layer';
import { noticeButton, noticeTexts } from '@/test-support/notice';
import { createLivePages } from '@/browser/live-pages';
import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';
import { createHostStore, type HostStore } from '@/storage/store';
import { ON_PANE, type OnScreen } from '@/domain/destinations';
import type { Attach, AttachState } from '@/tmux/attach';

import { useTitleSheet } from './use-title-sheet';

/**
 * The Edge Drawer through the chooser hook, as a screen drives it: open it,
 * then pick a row. The Attach is a stand-in that records what it was asked.
 */

let mockAttach: Attach | null = null;
/** What the Host Server's `snapshot` last pushed, or null when no Host Server is live. */
let mockLive: unknown = null;
const mockListeners = new Set<(host: string) => void>();
const mockReadTabs = jest.fn();
const mockLivePages = createLivePages();
const mockSync = { onRefusal: () => () => {} };
/** The app's records file, in memory. `hang` makes each read of it wait for ever. */
const mockFile = { contents: null as string | null, hang: false };
let mockStore: HostStore;
jest.mock('@/browser/live-pages-context', () => ({ useLivePages: () => ({ pages: mockLivePages, sync: mockSync }) }));

jest.mock('expo-router', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ isFocused: () => true }),
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: (effect: () => (() => void) | void) => React.useEffect(() => effect(), [effect]),
  };
});
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').CHROME }),
  useChooserLists: () => ['windows'],
}));
jest.mock('@/hooks/use-host-reading', () => ({
  useHostReading: (hostId: string) => ({
    ...jest.requireActual('@/topics/last-served').useLastServed(hostId), topics: { kind: 'absent', last: null }, listing: { phase: 'answered', sessions: [] }, read: async () => {}, problem: null }),
}));
jest.mock('@/hooks/use-host-entry', () => ({
  useHostEntry: () => ({ openSession: jest.fn(), openTopic: jest.fn(), busyCard: null, notices: [] }),
}));
// One holder for every render, as the app's context gives.
const mockHolder = { current: () => mockAttach };
jest.mock('@/tmux/attach-context', () => ({ useAttachHolder: () => mockHolder }));
jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn() }));
jest.mock('@/storage/device-store', () => ({ deviceHostStore: () => mockStore }));
jest.mock('@/tmux/ssh-connection', () => ({
  appConnections: () => ({
    listing: () => mockLive,
    subscribeListing: (listener: (host: string) => void) => { mockListeners.add(listener); return () => mockListeners.delete(listener); },
  }),
}));
jest.mock('@/browser/read-browser-tabs', () => ({ readBrowserTabs: (...args: unknown[]) => mockReadTabs(...args) }));

const GRAFANA: BrowserTab = { url: 'https://grafana.tail1234.ts.net/', title: 'Grafana', active: true };
const LOGS: BrowserTab = { url: 'https://logs.tail1234.ts.net/', title: 'Logs', active: true };

/** An Attach on Window 1 `editor` of Session `gs-server`, which has two Panes, and Window 2 `logs`. */
function fakeAttach() {
  const asked: string[] = [];
  const editor = { id: '@1', index: 1, name: 'editor', active: true, paneCount: 2, zoomed: false, command: 'nvim' };
  const logs = { id: '@2', index: 2, name: 'logs', active: false, paneCount: 1, zoomed: false, command: 'tail' };
  const pane = (index: number, active: boolean) => ({ index, id: `%${index}`, command: active ? 'nvim' : 'zsh', active, path: '/gs' });
  const state = {
    sessionName: 'gs-server', topic: null, typing: { kind: 'open' }, link: { kind: 'up' },
    topology: { windows: [editor, logs], activeWindow: editor, panes: [pane(0, true), pane(1, false)] },
    sessions: [{ name: 'gs-server', windowCount: 2 }, { name: 'dotfiles', windowCount: 1 }],
    previews: new Map(),
  } as unknown as AttachState;
  const attach = {
    hostId: 'host',
    state: () => state,
    subscribe: () => () => {},
    showTopic: () => () => {},
    refreshTopic: () => {},
    refreshTopology: () => {},
    refreshSessions: () => {},
    capturePreviews: () => {},
    switchSession: async () => {},
    selectWindow: async (id: string) => { asked.push(`window ${id}`); return 'now'; },
    selectPane: (id: string) => { asked.push(`pane ${id}`); return 'now'; },
  } as unknown as Attach;
  return { attach, asked };
}

type Chooser = ReturnType<typeof useTitleSheet>;
let renderer: ReactTestRenderer;
let chooser: Chooser;
const moved = jest.fn();
const openedTab = jest.fn();

function Screen({ attach, onScreen = ON_PANE }: { attach: Attach; onScreen?: OnScreen }) {
  const seen = useTitleSheet({ attach, state: attach.state(), hostId: 'host', onOpenTab: openedTab, onMoved: moved, onScreen });
  React.useEffect(() => { chooser = seen; });
  return <NoticeLayer notices={seen.notices}><Text>Terminal</Text></NoticeLayer>;
}

async function mountAndOpen() {
  const fake = fakeAttach();
  mockAttach = fake.attach;
  await act(async () => { renderer = create(<Screen attach={fake.attach} />); });
  await act(async () => { chooser.openDrawer(); });
  return fake;
}

/** The keys of the rows the drawer marks as on screen. */
const marked = () => chooser.drawer.rows.filter((row) => 'here' in row && row.here).map((row) => row.key);

const pick = (key: string) => act(async () => {
  const row = chooser.drawer.rows.find((each) => each.key === key);
  if (!row) throw new Error(`no row ${key} in ${chooser.drawer.rows.map((each) => each.key).join(', ')}`);
  chooser.drawer.onPick(row);
});

/**
 * The records on disk hold these Phone Tabs, and the app has read them once,
 * as it does before any Attach.
 */
async function onDisk(tabs: PhoneTab[]) {
  mockFile.contents = JSON.stringify({ hosts: [{ id: 'host', displayName: 'Dev Host' }], phoneTabs: tabs });
  mockStore = createHostStore(
    {
      read: () => (mockFile.hang ? new Promise<string | null>(() => {}) : Promise.resolve(mockFile.contents)),
      write: async (next) => { mockFile.contents = next; },
    },
    { get: async () => null, set: async () => {}, remove: async () => {} },
  );
  await mockStore.load();
}

beforeEach(async () => {
  mockFile.hang = false;
  await onDisk([]);
  jest.clearAllMocks();
  mockLive = null;
  for (const page of mockLivePages.all()) mockLivePages.close(page.id);
  mockReadTabs.mockImplementation(async (_host: string, window: string) =>
    ({ kind: 'listed', tabs: window === '@1' ? [GRAFANA] : [LOGS] }));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); });

it('opens the drawer, not the Title Sheet, reads no Tabs from the Host, and lists each Window’s Phone Tabs under it, and All tabs last', async () => {
  await onDisk([phoneTab(), phoneTab({ window: '@2', url: OTHER }), phoneTab({ owner: { kind: 'session', session: 'other' }, url: 'http://elsewhere/' })]);
  await mountAndOpen();

  expect(chooser.sheet.isPresented).toBe(false);
  expect(chooser.drawer.open).toBe(true);
  expect(mockReadTabs).not.toHaveBeenCalled();
  expect(chooser.drawer.rows.map((row) => row.key)).toEqual([
    'window:gs-server:@1', 'pane:%0', 'pane:%1', `tab:@1:${TAPPED}`,
    'window:gs-server:@2', `tab:@2:${OTHER}`,
    'all-tabs',
  ]);
});

it('goes to the Window of a Phone Tab first, then opens it, so the page is in its own Window’s Place', async () => {
  await onDisk([phoneTab({ window: '@2', url: OTHER })]);
  const { asked } = await mountAndOpen();

  await pick(`tab:@2:${OTHER}`);

  expect(asked).toEqual(['window @2']);
  expect(openedTab).toHaveBeenCalledWith(expect.objectContaining({ url: OTHER, window: '@2' }));
  expect(moved).not.toHaveBeenCalled();
  expect(chooser.drawer.open).toBe(false);
});

it('opens a Phone Tab of the Window on screen at once, at the page and scroll it was left at', async () => {
  await onDisk([phoneTab()]);
  const { asked } = await mountAndOpen();

  await pick(`tab:@1:${TAPPED}`);

  expect(asked).toEqual([]);
  expect(openedTab).toHaveBeenCalledWith(expect.objectContaining({ url: TAPPED, window: '@1', at: phoneTab() }));
});

const DOCS: BrowserTab = { url: 'https://docs.tail1234.ts.net/', title: 'Docs', active: false };
const WIKI: BrowserTab = { url: 'https://wiki.tail1234.ts.net/', title: 'Wiki', active: false };
const otherKeys = () => chooser.drawer.rows.filter((row) => row.kind === 'other').map((row) => row.key);
const allTabs = () => chooser.drawer.rows.find((row) => row.kind === 'all-tabs');

it('lists the pushed Tabs of the Window on screen above All tabs, the Tab the Browser shows first, with no read', async () => {
  mockLive = pushing({ '@1': [DOCS, GRAFANA], '@2': [LOGS] });
  await mountAndOpen();

  expect(otherKeys()).toEqual([`other:@1:${GRAFANA.url}`, `other:@1:${DOCS.url}`]);
  expect(chooser.drawer.rows.slice(-3).map((row) => row.key)).toEqual([...otherKeys(), 'all-tabs']);
  expect(allTabs()).toMatchObject({ hidden: 0 });
  expect(mockReadTabs).not.toHaveBeenCalled();
});

it('lists two Tabs that are not on the phone at most, and All tabs counts the rest', async () => {
  mockLive = pushing({ '@1': [DOCS, WIKI, GRAFANA, { ...LOGS, active: false }] });
  await mountAndOpen();

  expect(otherKeys()).toHaveLength(2);
  expect(allTabs()).toMatchObject({ hidden: 2 });
});

it('lists a Tab that is loaded on the phone one time', async () => {
  await onDisk([phoneTab({ url: GRAFANA.url, page: GRAFANA.url })]);
  mockLive = pushing({ '@1': [GRAFANA, DOCS] });
  await mountAndOpen();

  expect(otherKeys()).toEqual([`other:@1:${DOCS.url}`]);
});

it('lists no other Tab and reads nothing from a Host CLI that pushes no Tabs', async () => {
  mockLive = pushing({});
  await mountAndOpen();

  expect(otherKeys()).toEqual([]);
  expect(allTabs()).toMatchObject({ hidden: 0 });
  expect(mockReadTabs).not.toHaveBeenCalled();
});

it('opens a Tab that is not on the phone, in the Window on screen, and closes the drawer', async () => {
  mockLive = pushing({ '@1': [GRAFANA] });
  const { asked } = await mountAndOpen();

  await pick(`other:@1:${GRAFANA.url}`);

  expect(asked).toEqual([]);
  expect(openedTab).toHaveBeenCalledWith({ tab: null, url: GRAFANA.url, window: '@1', title: 'Grafana' });
  expect(chooser.drawer.open).toBe(false);
});

it('closes the drawer at All tabs and opens the Title Sheet at its Tabs in its place', async () => {
  const { asked } = await mountAndOpen();

  await pick('all-tabs');

  expect(chooser.drawer.open).toBe(false);
  expect(chooser.sheet.isPresented).toBe(true);
  expect(chooser.sheet.startAt).toBe('tabs');
  expect(asked).toEqual([]);
  expect(moved).not.toHaveBeenCalled();
});

it('opens the Title Sheet from the Header at its top', async () => {
  await mountAndOpen();
  await act(async () => { chooser.openTitleSheet(); });

  expect(chooser.sheet.startAt).toBeUndefined();
});

it('leaves the Web View in place until a Window pick runs', async () => {
  const { attach } = await mountAndOpen();
  let afterWait: (() => void) | undefined;
  attach.selectWindow = async (_id, ready) => { afterWait = ready; return 'waits'; };
  await pick('window:gs-server:@2');
  expect(chooser.drawer.open).toBe(false);
  expect(moved).not.toHaveBeenCalled();
  expect(afterWait).toBeDefined();
  await act(async () => { afterWait!(); });
  expect(moved).toHaveBeenCalledWith(null);
});

it('goes to a Pane and tells the screen it moved, so the Web View gives way to the Terminal Screen', async () => {
  const { asked } = await mountAndOpen();

  await pick('pane:%1');

  expect(asked).toEqual(['pane %1']);
  expect(moved).toHaveBeenCalledWith(null);
  expect(chooser.drawer.open).toBe(false);
});

it('marks the shown Tab on the Web View, and the active Pane once the screen is the terminal again', async () => {
  await onDisk([phoneTab({ url: GRAFANA.url })]);
  const fake = fakeAttach();
  mockAttach = fake.attach;
  const page: OnScreen = { kind: 'tab', url: GRAFANA.url };
  await act(async () => { renderer = create(<Screen attach={fake.attach} onScreen={page} />); });
  await act(async () => { chooser.openDrawer(); });

  expect(marked()).toEqual([`tab:@1:${GRAFANA.url}`]);

  await act(async () => { renderer.update(<Screen attach={fake.attach} onScreen={ON_PANE} />); });

  expect(marked()).toEqual(['pane:%0']);
});

it('says where a move from the closed drawer goes while it runs, and says a failure in an Event', async () => {
  const { attach } = await mountAndOpen();
  let fail!: (error: Error) => void;
  (attach as unknown as { selectWindow: () => Promise<void> }).selectWindow = () => new Promise((_resolve, reject) => { fail = reject; });

  await pick('window:gs-server:@2');
  expect(chooser.drawer.open).toBe(false);
  expect(chooser.going).toBe('gs-server:2');

  await act(async () => { fail(new Error('can not find window: 2')); });
  expect(chooser.going).toBeNull();
  expect(noticeTexts(renderer)).toEqual(['Could not go to gs-server', 'can not find window: 2', 'Try again']);
});

it('goes to the same Window on Try again, with the Attach the app holds now', async () => {
  const first = await mountAndOpen();
  (first.attach as unknown as { selectWindow: () => Promise<void> }).selectWindow = async () => { throw new Error('can not find window: 2'); };
  await pick('window:gs-server:@2');

  // A reconnect has made a new Attach since the move failed.
  const now = fakeAttach();
  mockAttach = now.attach;
  await act(async () => { renderer.update(<Screen attach={now.attach} />); });
  await act(async () => { noticeButton(renderer, 'Try again')!.props.onPress(); });

  expect(now.asked).toEqual(['window @2']);
  expect(moved).toHaveBeenCalled();
});

it('says why a Try again cannot go while another move runs, rather than doing nothing', async () => {
  const { attach } = await mountAndOpen();
  const failing = attach as unknown as { selectWindow: (index: number) => Promise<void> };
  failing.selectWindow = async () => { throw new Error('can not find window: 2'); };
  await pick('window:gs-server:@2');

  let land!: () => void;
  failing.selectWindow = () => new Promise((resolve) => { land = resolve; });
  await act(async () => { chooser.openDrawer(); });
  await pick('window:gs-server:@2');
  await act(async () => { noticeButton(renderer, 'Try again')!.props.onPress(); });

  expect(noticeTexts(renderer)).toEqual(['Could not go to gs-server', 'Another move is still going.', 'Try again']);
  await act(async () => { land(); });
});

/** A live Listing whose Window `@1` and `@2` have the pushed Tabs `byWindow`, and no key where it is absent. */
function pushing(byWindow: Record<string, BrowserTab[]>) {
  const window = (id: string, index: number) => ({
    id, index, name: id, active: index === 1, mark: null,
    browserTabs: id in byWindow ? { kind: 'pushed', tabs: byWindow[id] } : { kind: 'unknown' },
  });
  return { server: { kind: 'live' }, doubt: null, received: { snapshot: { sessions: [
    { id: '$1', name: 'gs-server', topic: null, windows: [window('@1', 1), window('@2', 2)] },
  ], pinned: [], unpinned: { above: [], below: [] }, no_topic: ['$1'] } } };
}

const TAPPED = 'http://127.0.0.1:3000/';
const OTHER = 'http://127.0.0.1:4000/';
const phoneTab = (over: Partial<PhoneTab> = {}): PhoneTab => ({
  id: null, hostId: 'host', owner: { kind: 'session', session: 'gs-server' }, window: '@1', url: TAPPED, page: `${TAPPED}docs`, title: '', scrollY: 120,
  at: '2026-12-05T10:00:00.000Z', ...over,
});
const tabKeys = () => chooser.drawer.rows.filter((row) => row.kind === 'tab').map((row) => row.key);

it('marks the Phone Tab on the Web View as the row on screen', async () => {
  await onDisk([phoneTab()]);
  const fake = fakeAttach();
  mockAttach = fake.attach;
  await act(async () => { renderer = create(<Screen attach={fake.attach} onScreen={{ kind: 'tab', url: TAPPED }} />); });
  await act(async () => { chooser.openDrawer(); });

  expect(marked()).toEqual([`tab:@1:${TAPPED}`]);
});

it('lists a Phone Tab in the render that opens the drawer, with no read of the records file', async () => {
  const fake = fakeAttach();
  mockAttach = fake.attach;
  await act(async () => { renderer = create(<Screen attach={fake.attach} />); });
  // The Web View writes its Phone Tab once the screen is up, and the file is slow to read.
  await act(async () => { await mockStore.rememberPhoneTab(phoneTab()); });
  await act(async () => { await mockStore.rememberPhoneTab(phoneTab({ window: '@2', url: OTHER })); });
  mockFile.hang = true;

  act(() => { chooser.openDrawer(); });

  expect(tabKeys()).toEqual([`tab:@1:${TAPPED}`, `tab:@2:${OTHER}`]);
});

it('lists a link tapped while the drawer is open at once, with no new open', async () => {
  await mountAndOpen();
  expect(tabKeys()).toEqual([]);

  await act(async () => { await mockStore.rememberPhoneTab(phoneTab()); });

  expect(tabKeys()).toEqual([`tab:@1:${TAPPED}`]);
});
