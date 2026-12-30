import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BottomSheet, Button, Picker, Text } from '@expo/ui/swift-ui';

import { CHROME } from '@/constants/app-theme';
import type { ScreenNotice } from '@/domain/screen-notice';

import { TitleSheet, type TitleSheetProps } from './title-sheet';
import type { TabRow } from '@/domain/window-pages';
import type { TabId } from '@/domain/window-tabs';
import type { TopicId } from '@/topics/environment';
import type { TopicRow } from './host-screen-row-view';

jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn() }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
/** The scroll state of the Windows list: what the sheet last asked it to scroll to. */
const mockScrolledTo = { value: null as string | null, set: jest.fn() };
jest.mock('@expo/ui/swift-ui', () => ({
  useNativeState: () => mockScrolledTo,
  BottomSheet: 'BottomSheet', Button: 'Button', Divider: 'Divider', Group: 'Group', Host: 'Host',
  HStack: 'HStack', Image: 'Image', List: 'List', Picker: 'Picker', ProgressView: 'ProgressView', RNHostView: ({ children }: { children: unknown }) => children, ScrollView: 'ScrollView',
  Section: ({ children, ...props }: { header?: React.ReactNode; children: React.ReactNode }) =>
    jest.requireActual('react').createElement('Section', props, jest.requireActual('react').createElement('SectionHeader', null, props.header), children),
  Spacer: 'Spacer', Text: 'Text', Toggle: 'Toggle', VStack: 'VStack', ZStack: 'ZStack',
  ContextMenu: Object.assign(({ children }: { children: unknown }) => children, { Items: 'ContextMenuItems', Trigger: ({ children }: { children: unknown }) => children }),
}));
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, {
  get: (_, name) => name === 'shapes' ? { rectangle: () => 'rectangle' } : (value: unknown) => ({ name, value }),
}));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({
  appearance: 'dark', palette: require('@/constants/app-theme').CHROME,
  sheetPalette: require('@/constants/app-theme').SHEET_COLOURS,
}) }));

/** A row for a Tab that the Host takes edits of. */
const tabRow = (title: string, over: Partial<TabRow> = {}): TabRow => {
  const address = `${title.toLowerCase()}.test`;
  return { key: title, window: '@1', tab: { id: title as TabId, url: `https://${address}/`, title, active: false }, phone: null, title, address, ...over };
};
let renderer: ReactTestRenderer;
let props: TitleSheetProps;
beforeEach(() => {
  props = {
    lists: ['sessions', 'windows'],
    isPresented: true, onDismiss: jest.fn(), notices: [], rows: [
      { kind: 'window', id: '@1', index: 0, name: 'shell', program: 'bash', current: true, mark: null },
    ], loading: false, onPick: jest.fn(),
    tabs: [tabRow('Preview')],
    onOpenTab: jest.fn(), onCloseTabs: jest.fn(), waiting: null,
    sessions: { cards: [{ id: 'work', title: 'work', detail: 'work · 1 window', preview: ['hello'], current: true }], loading: false, onSelect: jest.fn() },
  };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); });
async function mount() { await act(async () => { renderer = create(<TitleSheet {...props} />); }); }
async function select(tab: string) { await act(async () => renderer.root.findByType(Picker).props.onSelectionChange(tab)); }
function button(label: string) {
  return renderer.root.findAllByType(Button).find((node) => node.props.modifiers?.some((modifier: { name: string; value: unknown }) => modifier.name === 'accessibilityLabel' && modifier.value === label));
}

it('opens on Sessions and sends the picked Session without changing sheets', async () => {
  await mount();
  expect(renderer.root.findByType(Picker).props.selection).toBe('sessions');
  expect(button('Preview')).toBeUndefined();
  await act(async () => button('work')!.props.onPress());
  expect(props.sessions.onSelect).toHaveBeenCalledWith('work');
  expect(props.onDismiss).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType(BottomSheet)).toHaveLength(1);
});

it('keeps Windows and Browser Tabs within the same chooser', async () => {
  await mount();
  await select('windows');
  expect(button('work')).toBeUndefined();
  await act(async () => button('shell')!.props.onPress());
  expect(props.onPick).toHaveBeenCalledWith({ session: null, window: '@1' });
  await act(async () => button('Tab Preview')!.props.onPress());
  expect(props.onOpenTab).toHaveBeenCalledWith(props.tabs[0]);
  expect(props.onDismiss).not.toHaveBeenCalled();
  expect(renderer.root.findAllByType(BottomSheet)).toHaveLength(1);
});

const phoneTab = { id: null, hostId: 'h', owner: { kind: 'topic' as const, topicId: 't' }, window: '@1', url: 'http://127.0.0.1:3000/', page: 'http://127.0.0.1:3000/', title: '', scrollY: 0, at: '' };
const headers = () => renderer.root.findAllByType('Section' as never).flatMap((node) => (node.props.header ? [node.props.header.props] : []));

it('lists every Tab under one header, and says in the value which ones are on the phone', async () => {
  const vite = tabRow('Vite', { phone: phoneTab });
  props.tabs = [vite, tabRow('Logs')];
  await mount();
  await select('windows');
  const value = (label: string) => button(label)!.props.modifiers.find((modifier: { name: string }) => modifier.name === 'accessibilityValue')?.value;
  expect(headers().map((header) => header.children)).toEqual(['Tabs']);
  expect(value('Tab Vite')).toBe('on this phone');
  expect(value('Tab Logs')).toBeUndefined();
  const shown = renderer.root.findAllByType(Text).map((node) => String(node.props.children));
  expect(shown).toEqual(expect.arrayContaining(['Vite', 'vite.test · on this phone', 'Logs', 'logs.test']));
  await act(async () => button('Tab Vite')!.props.onPress());
  expect(props.onOpenTab).toHaveBeenCalledWith(vite);
});

it('names the Window of a Tab that is not the Window on screen', async () => {
  props.rows = [
    { kind: 'window', id: '@1', index: 1, name: 'shell', program: 'bash', current: true, mark: null },
    { kind: 'window', id: '@2', index: 2, name: 'e2e', program: 'zsh', current: false, mark: null },
  ];
  props.tabs = [tabRow('Vite', { window: '@2', phone: { ...phoneTab, window: '@2' } })];
  await mount();
  await select('windows');
  expect(renderer.root.findAllByType(Text).map((node) => String(node.props.children))).toContain('Window 2 e2e · vite.test · on this phone');
});

it('starts the Windows list at its Tabs when asked, and at its top otherwise', async () => {
  props.lists = ['windows'];
  props.tabs = [tabRow('Vite')];
  mockScrolledTo.set.mockClear();
  await mount();
  expect(mockScrolledTo.set).toHaveBeenLastCalledWith(null);

  await act(async () => renderer.update(<TitleSheet {...props} startAt="tabs" />));
  expect(mockScrolledTo.set).toHaveBeenLastCalledWith('tabs');

  await act(async () => renderer.update(<TitleSheet {...props} isPresented={false} startAt="tabs" />));
  expect(mockScrolledTo.set).toHaveBeenLastCalledWith(null);
});

it('has no header for a group with no rows', async () => {
  props.tabs = [];
  await mount();
  await select('windows');
  expect(headers()).toEqual([]);
});

it('shows Topics even when there are no Sessions', async () => {
  props.sessions.cards = [];
  props.lists = ['sessions', 'windows', 'topics'];
  props.topics = {
    sections: [{ id: 'topics', title: 'Topics', rows: [{ kind: 'note', text: 'A Topic read is pending.' }] }],
    palette: CHROME,
    notices: [], onOpenTopic: jest.fn(),
  };
  await mount();
  await select('topics');
  const texts = renderer.root.findAllByType(Text).map((node) => node.props.children);
  expect(texts).toContain('A Topic read is pending.');
  expect(texts).not.toContain('No Sessions');
});

it('starts at Sessions after the chooser closes and opens again', async () => {
  await mount();
  await select('windows');
  await act(async () => renderer.update(<TitleSheet {...props} isPresented={false} />));
  await act(async () => renderer.update(<TitleSheet {...props} isPresented />));
  expect(renderer.root.findByType(Picker).props.selection).toBe('sessions');
});

it('passes an Empty Topic pick to the existing Host entry action', async () => {
  const id = 'topic' as TopicId;
  const topic: TopicRow = {
    kind: 'topic', id, label: 'Empty work', note: null, mark: null, pinned: false, section: 'unbenched', dimmed: true,
    seed: { id, label: 'Empty work', note: null, state: 'empty', sessions: [], agentPanes: [] },
  };
  props.lists = ['sessions', 'windows', 'topics'];
  props.topics = {
    sections: [{ id: 'topics', title: 'Topics', rows: [topic] }],
    palette: CHROME,
    notices: [], onOpenTopic: jest.fn(),
  };
  await mount();
  await select('topics');
  await act(async () => button('Topic Empty work')!.props.onPress());
  expect(props.topics.onOpenTopic).toHaveBeenCalledWith(topic);
  expect(props.onDismiss).not.toHaveBeenCalled();
});

it('offers only the configured lists in their order', async () => {
  await mount();
  const labels = renderer.root.findByType(Picker).findAllByType(Text).map((node) => node.props.children);
  expect(labels).toEqual(['Sessions', 'Windows']);
});

it('shows Windows directly when it is the only enabled list', async () => {
  props.lists = ['windows'];
  await mount();
  expect(renderer.root.findAllByType(Picker)).toHaveLength(0);
  expect(button('shell')).toBeDefined();
  expect(button('work')).toBeUndefined();
});

it('starts with the first configured list after each open', async () => {
  props.lists = ['windows', 'sessions'];
  await mount();
  await select('sessions');
  await act(async () => renderer.update(<TitleSheet {...props} isPresented={false} />));
  await act(async () => renderer.update(<TitleSheet {...props} isPresented />));
  expect(renderer.root.findByType(Picker).props.selection).toBe('windows');
});

it('shows a remaining list when the selected list is disabled', async () => {
  await mount();
  await act(async () => renderer.update(<TitleSheet {...props} lists={['windows']} />));
  expect(button('shell')).toBeDefined();
  expect(button('work')).toBeUndefined();
});

const noop = () => {};
const retry = (key: string): ScreenNotice => ({ kind: 'blocker', key, title: 'Could not reach Dev', actions: [{ id: 'try-again', label: 'Try again', onPress: noop, testID: 'try-again' }] });

it('says a failure in the sheet\'s header, with one Try again, and not No Sessions', async () => {
  props.sessions = { ...props.sessions, cards: [], loading: false };
  await act(async () => { renderer = create(<TitleSheet {...props} notices={[retry('title-sheet-read')]} />); });
  const texts = renderer.root.findAllByType(Text).map((node) => node.props.children);
  expect(texts).not.toContain('No Sessions');
  expect(texts).toContain('Could not reach Dev · Try again');
});

it('keeps the Session row and gives the Host outage one retry in the header', async () => {
  const onPress = jest.fn();
  const text = 'No answer · Try now';
  props.status = { kind: 'problem', key: 'host', text, at: 1,
    more: { title: text, actions: [{ id: 'try-now', label: 'Try now', onPress }] } };
  props.notices = [retry('title-sheet-read')];
  await mount();
  expect(button('work')).toBeDefined();
  expect(button('Could not reach Dev · Try again')).toBeUndefined();
  await act(async () => button(text)!.props.onPress());
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(props.onDismiss).not.toHaveBeenCalled();
});

describe('the Topics tab', () => {
  const topics = (notices: ScreenNotice[]): TitleSheetProps['topics'] => ({
    sections: [], notices, palette: CHROME, onOpenTopic: jest.fn(),
  });
  const texts = () => renderer.root.findAllByType(Text).map((node) => node.props.children);

  it('says No Topics only when the read answered with none', async () => {
    props.lists = ['sessions', 'topics'];
    props.topics = topics([]);
    await mount();
    await select('topics');
    expect(texts()).toContain('No Topics');
  });

  it('says the wait or the refusal of the Topics read in the header, and not No Topics', async () => {
    props.lists = ['sessions', 'topics'];
    props.topics = topics([{ kind: 'wait', key: 'host-checking-topics', title: 'Checking Topics…' }]);
    await mount();
    await select('topics');
    expect(texts()).toContain('Checking Topics…');
    expect(texts()).not.toContain('No Topics');
  });
});

it('shows a spinner in the Window row whose pick or Window Action runs', async () => {
  props.rows = [
    { kind: 'window', id: '@1', index: 0, name: 'shell', program: 'bash', current: true, mark: null },
    { kind: 'window', id: '@2', index: 1, name: 'logs', program: null, current: false, mark: null },
  ];
  props.isRowBusy = (pick) => pick.window === '@2';
  await mount();
  await select('windows');
  expect(button('logs')!.findAllByType('ProgressView' as never)).toHaveLength(1);
  expect(button('shell')!.findAllByType('ProgressView' as never)).toHaveLength(0);
});

describe('every tab is one List with a row for each thing it lists', () => {
  type Node = ReturnType<typeof renderer.root.find>;
  /** The native views a node draws: a component of ours draws what it returns. */
  const drawn = (node: Node): Node[] => (node.children as (Node | string)[]).flatMap((child) =>
    typeof child === 'string' ? [] : typeof child.type === 'string' ? [child] : drawn(child));
  /** The rows of every Section: in a SwiftUI List, each native child of a Section is a row. */
  const rows = () => renderer.root.findAllByType('Section' as never).flatMap(drawn)
    .filter((node) => (node.type as unknown) !== 'SectionHeader');
  /** A List row that holds two Buttons presses both at a tap, so a row holds at most one. */
  const buttonsIn = (row: Node) => row.findAllByType(Button).length;

  it('gives the Sessions tab a List, a card to a row', async () => {
    props.sessions.cards = [...props.sessions.cards, { id: 'api', title: 'api', detail: 'api · 2 windows', preview: [], current: false }];
    await mount();
    expect(renderer.root.findAllByType('List' as never)).toHaveLength(1);
    expect(rows().map(buttonsIn)).toEqual([1, 1]);
  });

  it('gives the Topics tab a List, with a Section for each group under its title', async () => {
    props.lists = ['sessions', 'topics'];
    const topic = (id: string, label: string) => ({
      kind: 'topic', id, label, note: null, mark: null, pinned: false, dimmed: false, seed: { state: 'live' },
    }) as unknown as TopicRow;
    props.topics = {
      sections: [{ id: 'pinned', title: 'Pinned', rows: [topic('t1', 'API')] }, { id: 'rest', rows: [topic('t2', 'Docs')] }],
      notices: [], palette: CHROME, onOpenTopic: jest.fn(),
    } as unknown as TitleSheetProps['topics'];
    await mount();
    await select('topics');
    expect(renderer.root.findAllByType('List' as never)).toHaveLength(1);
    expect(headers().map((header) => header.children)).toEqual(['Pinned']);
    expect(rows().map(buttonsIn)).toEqual([1, 1]);
  });

  it('puts a Session and each of its Windows in rows of their own', async () => {
    props.rows = [{ kind: 'session', name: 'work', current: true, windows: [
      { kind: 'window', id: '@1', index: 0, name: 'shell', program: 'bash', current: true, mark: null },
      { kind: 'window', id: '@2', index: 1, name: 'logs', program: null, current: false, mark: null },
    ] }];
    props.tabs = [];
    await mount();
    await select('windows');
    expect(rows().map(buttonsIn)).toEqual([1, 1, 1]);
    await act(async () => button('logs')!.props.onPress());
    expect(props.onPick).toHaveBeenCalledWith({ session: 'work', window: '@2' });
  });
});

it('closes a Tab from its long-press menu only, and has no menu when the Host takes no edits of a Tab', async () => {
  const shared = tabRow('Docs');
  const own = tabRow('Vite', { tab: null, phone: phoneTab });
  props.tabs = [shared, own, tabRow('Old', { tab: { url: 'https://old.test/', title: 'Old', active: false } })];
  await mount();
  await select('windows');
  const closers = renderer.root.findAllByType(Button).filter((node) => node.props.label === 'Close');
  expect(closers.map((node) => node.props.role)).toEqual(['destructive', 'destructive']);
  for (const closer of closers) await act(async () => closer.props.onPress());
  expect((props.onCloseTabs as jest.Mock).mock.calls).toEqual([[[shared]], [[own]]]);
});

it('says above the Tabs that a change waits for the Host', async () => {
  props.waiting = '1 change waits for Home';
  await mount();
  await select('windows');
  expect(renderer.root.findAllByType(Text).map((node) => String(node.props.children))).toContain('1 change waits for Home');
});

describe('Select', () => {
  const labelled = (label: string) => renderer.root.findAllByType(Button).find((node) => node.props.label === label);
  const press = async (label: string) => { await act(async () => (button(label) ?? labelled(label))!.props.onPress()); };
  const [docs, vite, logs] = [tabRow('Docs'), tabRow('Vite'), tabRow('Logs')];
  beforeEach(async () => {
    props.tabs = [docs, vite, logs];
    await mount();
    await select('windows');
  });

  it('closes the checked Tabs in one step, and opens none of them', async () => {
    await press('Select Tabs');
    expect(labelled('Close') === undefined).toBe(true);
    await press('Tab Docs');
    await press('Tab Vite');
    await press('Tab Logs');
    await press('Tab Vite');
    await press('Close 2 Tabs');
    expect((props.onCloseTabs as jest.Mock).mock.calls).toEqual([[[docs, logs]]]);
    expect(props.onOpenTab).not.toHaveBeenCalled();
    expect(button('Select Tabs')).toBeDefined();
  });

  it('checks every Tab with Select All, and none with Deselect All', async () => {
    await press('Select Tabs');
    await press('Select All');
    expect(labelled('Close 3 Tabs')).toBeDefined();
    await press('Deselect All');
    expect(labelled('Close 0 Tabs')).toBeDefined();
    await press('Done Selecting');
    await press('Tab Docs');
    expect(props.onOpenTab).toHaveBeenCalledWith(docs);
  });

  it('leaves out a checked Tab that another client closes meanwhile', async () => {
    await press('Select Tabs');
    await press('Select All');
    props.tabs = [docs, logs];
    await act(async () => renderer.update(<TitleSheet {...props} />));
    await press('Close 2 Tabs');
    expect((props.onCloseTabs as jest.Mock).mock.calls).toEqual([[[docs, logs]]]);
  });

  it('is not there when the Host takes no edits of its Tabs', async () => {
    props.tabs = [tabRow('Old', { tab: { url: 'https://old.test/', title: 'Old', active: false } })];
    await act(async () => renderer.update(<TitleSheet {...props} />));
    expect(button('Select Tabs') === undefined).toBe(true);
  });
});

it('keeps Undo where the closed Tabs were, including the last Tab', async () => {
  const before = [tabRow('Docs'), tabRow('Web')];
  const undo = jest.fn();
  props.closed = { before, rows: before, title: 'Closed 2 Tabs', undo };
  props.tabs = [];
  await mount();
  await select('windows');
  expect(button('Tab Docs')).toBeUndefined();
  expect(button('Undo closing Web')).toBeDefined();
  await act(async () => button('Undo closing Docs')!.props.onPress());
  expect(undo).toHaveBeenCalledTimes(1);
});
