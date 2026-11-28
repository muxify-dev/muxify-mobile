import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { Entry } from '@/chat/conversation';
import { emptyConversation, type ConversationState } from '@/chat/conversation-store';
import type { TerminalPalette } from '@/constants/app-theme';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';

import { ROWS_PER_FRAME, SCREENFUL } from '@/hooks/use-row-budget';

import { ChatView } from './chat-view';

const SENTINEL = 'SENTINEL-ENTRY-TEXT';
const recorded: string[] = [];

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (_tag: string, text: string) => mockRecord(text) }) }));
const mockRecord = (text: string) => recorded.push(text);
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'View' }, useAnimatedStyle: () => ({}) }));

const palette = { background: '#000', foreground: '#fff', dim: '#888', grey: '#444444' } as TerminalPalette;
const swipe = { offset: { get: () => 0 }, swipes: false, isTransitioning: () => false, drag() {}, swipe() {}, cancel() {} } as unknown as PaneSwipe;

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, thread: null, clipped: null, meta: null, turn: 1, ...over,
});
const conversation = (entries: Entry[], over: Partial<ConversationState> = {}): ConversationState => ({
  ...emptyConversation, id: 'c1', agent: 'claude', status: 'working', count: entries.length, entries, ...over,
});

let renderer: ReactTestRenderer;
const mount = (state: ConversationState, shown = true) => act(async () => {
  renderer = create(<ChatView scrollKey="k" conversation={state} statusSince={Date.now() - 2 * 60_000} palette={palette} appearance="dark" swipe={swipe} width={400} shown={shown} />);
});
/** Mounts the rows: the budget grows a frame at a time. */
const mountAll = async (state: ConversationState) => { await mount(state); await frames(12); };
const texts = () => renderer.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''));
const frames = async (count: number) => { for (let i = 0; i < count; i++) await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); }); };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  recorded.length = 0;
});
afterEach(() => act(async () => renderer?.unmount()));

describe('the Chat View', () => {
  const tools = conversation([
    entry(0, { role: 'user', text: 'Fix the test' }),
    entry(1, { text: 'I will run it.' }),
    entry(2, { role: 'tool_call', tool: 'Bash', call: 'c1', text: '{"command":"go test ./..."}' }),
    entry(3, { role: 'tool_result', call: 'c1', text: 'FAIL parser', clipped: 8144 }),
  ], { markers: [{ before: 1, kind: 'resumed' }] });

  it('draws the rows, a marker line, a closed tool row with its summary and size, and the Status row last', async () => {
    await mountAll(tools);
    const said = texts();
    expect(said).toEqual(expect.arrayContaining(['Fix the test', 'I will run it.', 'resumed', 'Bash', 'go test ./...', '8.0 KB', 'working · 2 min']));
    expect(said).not.toContain('FAIL parser');
  });

  it('opens a tool row on a tap and shows its input and result', async () => {
    await mountAll(tools);
    const row = renderer.root.findAll((node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function' && String(node.props.accessibilityLabel).startsWith('Bash'))[0]!;
    await act(async () => row.props.onPress());
    expect(texts()).toEqual(expect.arrayContaining(['{"command":"go test ./..."}', 'FAIL parser']));
  });

  it('says that no turn came yet when the Agent has no Status, and that nothing was said for no Entries', async () => {
    await mount(conversation([], { status: null }));
    expect(texts()).toEqual(expect.arrayContaining(['No turn yet', 'Nothing said yet']));
  });

  it('shows a progress line while the head says there are Entries and none came', async () => {
    await mount(conversation([], { count: 40 }));
    expect(renderer.root.findAll((node) => node.props.testID === 'chat-loading').length).toBeGreaterThan(0);
  });

  it('mounts one screenful of rows, then the rest a few at a time', async () => {
    await mount(conversation(Array.from({ length: 200 }, (_, i) => entry(i))));
    const mounted = () => texts().filter((text) => text.startsWith('entry ')).length;
    expect(mounted()).toBe(0);
    await frames(3);
    expect(mounted()).toBe(ROWS_PER_FRAME * 3);
    await frames(20);
    expect(mounted()).toBe(SCREENFUL);
  });

  it('stays mounted and unseen while the Terminal View shows', async () => {
    await mount(tools, false);
    const view = renderer.root.find((node) => node.props.testID === 'chat-view');
    expect(view.props.pointerEvents).toBe('none');
    expect(view.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('writes no Entry text to the Log', async () => {
    await mountAll(conversation([entry(0, { text: SENTINEL }), entry(1, { role: 'tool_call', tool: 'Bash', call: 'x', text: SENTINEL })]));
    expect(texts().join('\n')).toContain(SENTINEL);
    expect(recorded.join('\n')).not.toContain(SENTINEL);
  });
});
