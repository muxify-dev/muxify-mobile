import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { NoticeLayer } from '@/components/notice-layer';
import { noticeButton, noticeTexts } from '@/test-support/notice';
import { createLivePages } from '@/browser/live-pages';
import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';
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
let mockPhoneTabs: PhoneTab[] = [];
jest.mock('@/browser/live-pages-context', () => ({ useLivePages: () => ({ pages: mockLivePages }) }));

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
  useSettings: () => ({ appearance: 'dark', palette: require('@/constants/app-theme').AppPalettes.dark }),
  useChooserLists: () => ['windows'],
}));
jest.mock('@/hooks/use-host-reading', () => ({
  useHostReading: () => ({ topics: { kind: 'absent' }, listing: { phase: 'answered', sessions: [] }, read: async () => {}, problem: null }),
}));
jest.mock('@/hooks/use-host-entry', () => ({
  useHostEntry: () => ({ openSession: jest.fn(), openTopic: jest.fn(), busyCard: null, notices: [] }),
}));
// One holder for every render, as the app's context gives.
const mockHolder = { current: () => mockAttach };
jest.mock('@/tmux/attach-context', () => ({ useAttachHolder: () => mockHolder }));
jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn() }));
jest.mock('@/storage/device-store', () => ({
  deviceHostStore: () => ({
    load: async () => ({ hosts: [{ id: 'host', displayName: 'Dev Host' }] }), placeFor: async () => null,
    phoneTabsFor: async () => mockPhoneTabs,
  }),
}));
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
    sessionName: 'gs-server', topic: null, typing: { kind: 'open' },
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
    selectWindow: async (index: number) => { asked.push(`window ${index}`); },
    selectPane: (id: string) => { asked.push(`pane ${id}`); return true; },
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

beforeEach(() => {
  jest.clearAllMocks();
  mockLive = null;
  mockPhoneTabs = [];
  for (const page of mockLivePages.all()) mockLivePages.close(page.id);
  mockReadTabs.mockImplementation(async (_host: string, window: string) =>
    ({ kind: 'listed', tabs: window === '@1' ? [GRAFANA] : [LOGS] }));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); });

it('opens the drawer, not the Title Sheet, and lists the Tabs of every Window it lists under that Window', async () => {
  await mountAndOpen();

  expect(chooser.sheet.isPresented).toBe(false);
  expect(chooser.drawer.open).toBe(true);
  expect(mockReadTabs.mock.calls.map(([, window]) => window).sort()).toEqual(['@1', '@2']);
  expect(chooser.drawer.rows.map((row) => row.key)).toEqual([
    'window:gs-server:@1', 'pane:%0', 'pane:%1', `tab:@1:${GRAFANA.url}`,
    'window:gs-server:@2', `tab:@2:${LOGS.url}`,
  ]);
});

it('goes to the Window of a Tab first, then opens the Tab, so the Tab is in its own Window’s Place', async () => {
  const { asked } = await mountAndOpen();

  await pick(`tab:@2:${LOGS.url}`);

  expect(asked).toEqual(['window 2']);
  expect(openedTab).toHaveBeenCalledWith(expect.objectContaining({ tab: LOGS, phone: null }));
  expect(moved).not.toHaveBeenCalled();
  expect(chooser.drawer.open).toBe(false);
});

it('opens a Tab of the Window on screen at once', async () => {
  const { asked } = await mountAndOpen();

  await pick(`tab:@1:${GRAFANA.url}`);

  expect(asked).toEqual([]);
  expect(openedTab).toHaveBeenCalledWith(expect.objectContaining({ tab: GRAFANA, phone: null }));
});

it('goes to a Pane and tells the screen it moved, so the Web View gives way to the Terminal Screen', async () => {
  const { asked } = await mountAndOpen();

  await pick('pane:%1');

  expect(asked).toEqual(['pane %1']);
  expect(moved).toHaveBeenCalledWith(null);
  expect(chooser.drawer.open).toBe(false);
});

it('marks the shown Tab on the Web View, and the active Pane once the screen is the terminal again', async () => {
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

  expect(now.asked).toEqual(['window 2']);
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
  ] } } };
}

it('lists the pushed Tabs in the first frame, with no read, and leaves out those the phone cannot reach', async () => {
  const local = { ...LOGS, url: 'http://localhost:3000/' };
  mockLive = pushing({ '@1': [GRAFANA, local], '@2': [] });

  await mountAndOpen();

  expect(mockReadTabs).not.toHaveBeenCalled();
  expect(chooser.drawer.rows.map((row) => row.key)).toEqual(['window:gs-server:@1', 'pane:%0', 'pane:%1', `tab:@1:${GRAFANA.url}`, 'window:gs-server:@2']);
});

it('shows a Tab that the Host Server pushes while the drawer is open', async () => {
  mockLive = pushing({ '@1': [GRAFANA], '@2': [] });
  await mountAndOpen();
  expect(chooser.drawer.rows.map((row) => row.key)).not.toContain(`tab:@2:${LOGS.url}`);

  mockLive = pushing({ '@1': [GRAFANA], '@2': [LOGS] });
  await act(async () => { mockListeners.forEach((listener) => listener('host')); });

  expect(chooser.drawer.rows.map((row) => row.key)).toContain(`tab:@2:${LOGS.url}`);
  expect(mockReadTabs).not.toHaveBeenCalled();
});

it('reads the Tabs of a Window that has no pushed Tabs, as a Host CLI that does not push them needs', async () => {
  mockLive = pushing({ '@1': [GRAFANA] });

  await mountAndOpen();

  expect(mockReadTabs.mock.calls.map(([, window]) => window)).toEqual(['@2']);
  expect(chooser.drawer.rows.map((row) => row.key)).toContain(`tab:@1:${GRAFANA.url}`);
  expect(chooser.drawer.rows.map((row) => row.key)).toContain(`tab:@2:${LOGS.url}`);
});

const TAPPED = 'http://127.0.0.1:3000/';
const phoneTab = (over: Partial<PhoneTab> = {}): PhoneTab => ({
  hostId: 'host', owner: { kind: 'session', session: 'gs-server' }, window: '@1', url: TAPPED, page: `${TAPPED}docs`, scrollY: 120,
  at: '2026-12-05T10:00:00.000Z', ...over,
});
const tabKeys = () => chooser.drawer.rows.filter((row) => row.kind === 'tab').map((row) => row.key);

it('lists a stored Phone Tab first under its Window, ahead of the Mac’s Tabs, and opens it at the page and scroll it was left at', async () => {
  mockPhoneTabs = [phoneTab(), phoneTab({ window: '@2', url: 'http://127.0.0.1:4000/' }), phoneTab({ owner: { kind: 'session', session: 'other' }, url: 'http://elsewhere/' })];
  await mountAndOpen();

  expect(tabKeys()).toEqual([`tab:@1:${TAPPED}`, `tab:@1:${GRAFANA.url}`, 'tab:@2:http://127.0.0.1:4000/', `tab:@2:${LOGS.url}`]);

  await pick(`tab:@1:${TAPPED}`);
  expect(openedTab).toHaveBeenCalledWith(expect.objectContaining({ phone: phoneTab() }));
});

it('lists the same URL as a Phone Tab and a Mac Tab once, as the phone one that is also on the Mac', async () => {
  mockPhoneTabs = [phoneTab({ url: GRAFANA.url })];
  await mountAndOpen();

  expect(tabKeys()).toEqual([`tab:@1:${GRAFANA.url}`, 'tab:@2:' + LOGS.url]);
  expect(chooser.drawer.rows.find((row) => row.kind === 'tab')).toMatchObject({ page: { onPhone: true, alsoOnMac: true, tab: { title: 'Grafana' } } });
});

it('moves a Mac Tab with a Live Page up, and back down once the page is closed', async () => {
  mockLive = pushing({ '@1': [LOGS, GRAFANA], '@2': [] });
  const page = mockLivePages.open({ hostId: 'host', owner: { kind: 'session', session: 'gs-server' }, url: GRAFANA.url, window: null }, { page: GRAFANA.url, scrollY: 0 });
  await mountAndOpen();
  expect(tabKeys()).toEqual([`tab:@1:${GRAFANA.url}`, `tab:@1:${LOGS.url}`]);
  expect(chooser.drawer.rows.find((row) => row.kind === 'tab')).toMatchObject({ page: { onPhone: true, alsoOnMac: true } });

  await act(async () => { mockLivePages.close(page.id); });

  expect(tabKeys()).toEqual([`tab:@1:${LOGS.url}`, `tab:@1:${GRAFANA.url}`]);
});

it('marks the Phone Tab on the Web View as the row on screen', async () => {
  mockPhoneTabs = [phoneTab()];
  const fake = fakeAttach();
  mockAttach = fake.attach;
  await act(async () => { renderer = create(<Screen attach={fake.attach} onScreen={{ kind: 'tab', url: TAPPED }} />); });
  await act(async () => { chooser.openDrawer(); });

  expect(marked()).toEqual([`tab:@1:${TAPPED}`]);
});
