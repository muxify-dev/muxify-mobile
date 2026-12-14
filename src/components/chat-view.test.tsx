import React, { useEffect, useState, type ComponentProps } from 'react';
import { FlatList } from 'react-native';
import { act, create, type ReactTestRenderer, type ReactTestRendererNode } from 'react-test-renderer';

import type { ConversationEntries, Entry, Subagent } from '@/chat/conversation';
import { emptyConversation, withOlderEntries, type ConversationState } from '@/chat/conversation-store';
import { entryReader } from '@/chat/older-entries';
import type { TerminalPalette } from '@/constants/app-theme';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';
import { systemClock } from '@/lib/clock';
import type { TestClock } from '@/lib/test-clock';

import { deviceScrollLog } from '@/diagnostics/device-scroll-log';
import { ROWS_PER_FRAME, SCREENFUL } from '@/hooks/use-row-budget';
import { HostServerError } from '@/ssh/host-server-channel';
import { fakeHostServer } from '@/test-support/fake-host-server';

import { createComposer, type Composer } from '@/composer/composer';
import { usePendingMessages } from '@/hooks/use-pending-messages';
import type { MessageId } from '@/tmux/input-lane';

import { ChatView, useChatNotices, type ChatViewProps } from './chat-view';
import { NoticeLayer } from './notice-layer';

const SENTINEL = 'SENTINEL-ENTRY-TEXT';
const recorded: string[] = [];
/** The same lines with the tag they were recorded under. */
const recordedWithTag: string[] = [];

jest.mock('@/constants/theme', () => ({ Fonts: { mono: 'Menlo' } }));
jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: (tag: string, text: string) => mockRecord(tag, text) }) }));
const mockRecord = (tag: string, text: string) => { recorded.push(text); recordedWithTag.push(`${tag} ${text}`); };
jest.mock('@/hooks/use-keyboard', () => ({ subscribeKeyboard: () => () => {} }));
jest.mock('expo-symbols', () => ({ SymbolView: 'SymbolView' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => mockCopy(text) }));
const copied: string[] = [];
const mockCopy = (text: string) => { copied.push(text); return Promise.resolve(true); };
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({ palette: jest.requireActual('@/constants/app-theme').AppPalettes.dark, appearance: 'dark' }),
}));
// The layers of the screen and of the sheet time their Waits with the Clock, so a test moves it by hand.
jest.mock('@/lib/clock', () => ({
  ...jest.requireActual('@/lib/clock'),
  systemClock: jest.requireActual('@/lib/test-clock').createTestClock(Date.now()),
}));
jest.mock('./presence', () => ({ Presence: ({ shown, children }: { shown: boolean; children: unknown }) => (shown ? children : null) }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'View' }, useAnimatedStyle: () => ({}) }));

const palette = { background: '#000', foreground: '#fff', dim: '#888', grey: '#444444' } as TerminalPalette;
const swipe = { offset: { get: () => 0 }, swipes: false, isTransitioning: () => false, drag() {}, swipe() {}, cancel() {} } as unknown as PaneSwipe;

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null, ...over,
});
const conversation = (entries: Entry[], over: Partial<ConversationState> = {}): ConversationState => ({
  ...emptyConversation, id: 'c1', agent: 'claude', status: 'working', count: entries.length, entries, ...over,
});

const LEAVE = { label: 'Show Terminal', onPress: () => {} };

/** The Terminal Screen's part: the notices of the Chat View in a layer of the screen's own. */
function Chat({ onOlder = () => {}, ...props }: Omit<ChatViewProps, 'chat'> & { onOlder?: (id: string, older: ConversationEntries) => void }) {
  const chat = useChatNotices({ conversation: props.conversation, pending: props.pending, start: props.start, read: props.read, onOlder, onLeave: LEAVE });
  return (
    <NoticeLayer notices={chat.notices}>
      <ChatView {...props} chat={chat} />
    </NoticeLayer>
  );
}
let renderer: ReactTestRenderer;
const mount = (
  state: ConversationState | null, shown = true, statusSince: number | null = systemClock.now() - 2 * 60_000,
  extra: Partial<ComponentProps<typeof Chat>> = {},
) => act(async () => {
  renderer = create(
    <Chat
      scrollKey="k" conversation={state} statusSince={statusSince} palette={palette} appearance="dark"
      swipe={swipe} width={400} shown={shown} read={null} onOpenThread={() => {}} onLink={() => {}} {...extra}
    />,
  );
});
/** Mounts the rows: the budget grows a frame at a time. */
const mountAll = async (state: ConversationState) => { await mount(state); await frames(12); };
const byTestID = (id: string) => renderer.root.findAll((node) => node.props.testID === id && typeof node.type === 'string');
function textContent(node: ReactTestRendererNode): string {
  if (typeof node === 'string') return node;
  if (node.type === 'TextInput' && typeof node.props.value === 'string') return node.props.value;
  return (node.children ?? []).map(textContent).join('');
}
function visibleText(node: ReactTestRendererNode): string[] {
  if (typeof node === 'string') return [node];
  if (node.type === 'Text' || node.type === 'TextInput') return [textContent(node)];
  return (node.children ?? []).flatMap(visibleText);
}
const texts = () => [renderer.toJSON()].flat().flatMap((node) => node === null ? [] : visibleText(node));
const sheetText = () => byTestID('whole-entry-piece').map((node) => node.props.value).join('');
/** What the native list reports for a scroll event at `y`. */
const scrollEvent = (y: number) => ({ nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 400, height: 5000 }, layoutMeasurement: { width: 400, height: 640 } } });
const press = (label: string) => act(async () => {
  renderer.root.find((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function').props.onPress();
});
/** The native list (ADR 0072), and an event that it sends. */
const nativeList = () => renderer.root.find((node) => typeof node.props.onChatListEvent === 'function' && typeof node.type !== 'string');
const fromNative = (event: unknown) => act(async () => { nativeList().props.onChatListEvent({ nativeEvent: event }); });
/** Whether the node with the test id is in the native list's Bottom Slot. */
const inSlot = (id: string) => nativeList().findAll((node) => node.props.testID === id).length > 0;
const frames = async (count: number) => { for (let i = 0; i < count; i++) await act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); }); };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  recorded.length = 0;
  deviceScrollLog().set(false);
  recordedWithTag.length = 0;
  copied.length = 0;
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
});
/** Past the 0.5 s before a Wait shows. */
const afterHalfSecond = () => act(async () => { (systemClock as TestClock).advance(600); });

describe('the Chat View', () => {
  it('uses the Host clock to display the age of the Status', async () => {
    const clockOffset = -3_600_000;
    await mount(conversation([], { status: 'done', clockOffset }), true, systemClock.now() + clockOffset - 40 * 60_000);
    expect(texts()).toContain('Claude Code · done · 40 min ago');
  });

  const tools = conversation([
    entry(0, { role: 'user', text: 'Fix the test' }),
    entry(1, { text: 'I will run it.' }),
    entry(2, { role: 'tool_call', tool: 'Bash', call: 'c1', text: '{"command":"go test ./..."}' }),
    entry(3, { role: 'tool_result', call: 'c1', text: 'FAIL parser', clipped: 8144 }),
  ], { markers: [{ before: 1, kind: 'resumed', at: null }] });

  it('draws the rows, a marker line, a closed tool row with its summary and size, and the Status row last', async () => {
    await mountAll(tools);
    const said = texts();
    expect(said).toEqual(expect.arrayContaining(['Fix the test', 'I will run it.', 'resumed', 'Bash', 'go test ./...', '8.0 KB', 'Claude Code · working · 2 min ago']));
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
    await afterHalfSecond();
    expect(byTestID('notice-wait').length).toBeGreaterThan(0);
    expect(texts()).toContain('Loading the conversation');
  });

  it('shows the progress line, and no "Nothing said yet", before the feed of an Agent\'s Pane answers', async () => {
    await mount(null, true, null);
    await afterHalfSecond();
    expect(byTestID('notice-wait').length).toBeGreaterThan(0);
    expect(texts()).toContain('Loading the conversation');
    expect(texts()).not.toContain('Nothing said yet');
  });

  describe('on the native list', () => {
    it('draws the Status row in its Bottom Slot, after the rows', async () => {
      await mount(conversation([entry(0), entry(1)]), true, systemClock.now(), { nativeChosen: true });
      expect(inSlot('chat-status')).toBe(true);
      expect(texts()).not.toContain('Nothing said yet');
    });

    it('says "Starting <Agent>…" in its Bottom Slot while the Agent starts', async () => {
      await mount(null, true, null, { start: { agent: 'claude', since: null }, nativeChosen: true });
      expect(inSlot('chat-starting')).toBe(true);
      expect(texts()).toContain('Starting Claude Code…');
    });

    it('says "Nothing said yet" in its Bottom Slot for a chat with no row', async () => {
      await mount(conversation([], { id: null, agent: 'codex', status: null }), true, null, { nativeChosen: true });
      expect(nativeList().findAll((node) => node.props.children === 'Nothing said yet')).not.toHaveLength(0);
    });
  });

  describe("while the Agent starts", () => {
    const approvals = (onToTerminal: () => void) => ({ answers: {} as never, onToTerminal, onSheet: () => {} });
    const clock = systemClock as TestClock;
    let now = 0;
    // The Host's since is in whole seconds: each test starts on a whole second of the phone's clock.
    const starting = (ago: number | null) => ({ agent: 'claude', since: ago === null ? null : now - ago });
    const wait = (ms: number) => act(async () => { clock.advance(ms); });

    beforeEach(() => {
      clock.advance(1000 - (clock.now() % 1000));
      now = clock.now() / 1000;
    });

    it('says "Starting <Agent>…" in place of the progress line, the rows and the Status row, before the feed answers', async () => {
      await mount(null, true, null, { start: starting(0) });
      expect(texts()).toContain('Starting Claude Code…');
      expect(byTestID('chat-loading')).toHaveLength(0);
      expect(texts()).not.toContain('Nothing said yet');
      expect(byTestID('chat-show-terminal')).toHaveLength(0);
    });

    it('says it too from the head of an Agent with no conversation yet, with no Status row', async () => {
      await mount(conversation([], { id: null, status: null, starting: true }), true, clock.now(), { start: starting(0) });
      expect(texts()).toContain('Starting Claude Code…');
      expect(texts()).not.toContain('No turn yet');
    });

    it('says that the start takes long 15 s after the Host\'s since, and then offers Show terminal as the way on', async () => {
      const toTerminal = jest.fn();
      await mount(null, true, null, { start: starting(1), approvals: approvals(toTerminal) });
      expect(texts().join(' ')).not.toContain('taking long');
      await wait(13_999);
      expect(texts().join(' ')).not.toContain('taking long');
      expect(byTestID('chat-show-terminal')).toHaveLength(0);

      await wait(1);
      expect(texts()).toContain('Claude Code is taking long to start. It can be waiting for an answer in its terminal.');
      expect(texts()).toContain('Starting Claude Code…');
      await press('Show terminal');
      expect(toTerminal).toHaveBeenCalledTimes(1);
    });

    it('says it at once for a start that began more than 15 s ago by the Host\'s clock', async () => {
      await mount(null, true, null, { start: starting(40), approvals: approvals(() => {}) });
      expect(texts().join(' ')).toContain('taking long to start');
      expect(byTestID('chat-show-terminal')).toHaveLength(1);
    });

    it('counts the Host\'s since in the Host\'s clock, which the head says is ahead of the phone\'s', async () => {
      await mount(conversation([], { id: null, status: null, starting: true, clockOffset: 30_000 }), true, null, { start: starting(10) });
      expect(texts().join(' ')).toContain('taking long to start');
    });

    it('counts from the first show when the Host gave no since', async () => {
      await mount(null, true, null, { start: starting(null), approvals: approvals(() => {}) });
      await wait(14_999);
      expect(texts().join(' ')).not.toContain('taking long');
      await wait(1);
      expect(texts().join(' ')).toContain('taking long to start');
    });

    it('names a Codex that is ready and has no conversation as an empty chat, with no start line', async () => {
      await mount(conversation([], { id: null, agent: 'codex', status: null }), true, null);
      expect(texts()).toContain('Nothing said yet');
      expect(texts().join(' ')).not.toContain('Starting');
    });
  });

  it('mounts one screenful of rows, then the rest a few at a time', async () => {
    jest.useFakeTimers();
    const advanceFrames = async (count: number) => {
      for (let frame = 0; frame < count; frame++) {
        await act(async () => { jest.advanceTimersByTime(16); });
      }
    };
    try {
      await mount(conversation(Array.from({ length: 200 }, (_, i) => entry(i))));
      const mounted = () => texts().filter((text) => text.startsWith('entry ')).length;
      expect(mounted()).toBe(0);
      await advanceFrames(3);
      expect(mounted()).toBe(ROWS_PER_FRAME * 3);
      await advanceFrames(20);
      expect(mounted()).toBe(SCREENFUL);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the oldest row it mounted when a new row comes, so the rows scrolled to stay where they are', async () => {
    const forty = Array.from({ length: 40 }, (_, i) => entry(i));
    await mountAll(conversation(forty));
    // The rows the list has to draw: in this renderer, with no layout, FlatList draws only its first screenful.
    const mounted = () => (renderer.root.findByType(FlatList).props.data as { key: string }[]).map((row) => row.key);
    expect(mounted()).toContain('entry 24');
    await act(async () => renderer.update(
      <Chat
        scrollKey="k" conversation={conversation([...forty, entry(40)])} statusSince={systemClock.now() - 2 * 60_000} palette={palette} appearance="dark"
        swipe={swipe} width={400} shown read={null} onOpenThread={() => {}} onLink={() => {}}
      />,
    ));
    await frames(2);
    expect(mounted()).toEqual(expect.arrayContaining(['entry 24', 'entry 40']));
    expect(mounted()).toHaveLength(SCREENFUL + 1);
  });

  it('stays mounted and unseen while the Terminal View shows', async () => {
    await mount(tools, false);
    const view = renderer.root.find((node) => node.props.testID === 'chat-view');
    expect(view.props.pointerEvents).toBe('none');
    expect(view.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('draws harness Entries: a command bubble, its output closed after three lines, and a notice that opens to its result', async () => {
    await mountAll(conversation([
      entry(0, { role: 'command', text: '! make test' }),
      entry(1, { role: 'command_output', text: 'one\ntwo\nthree\nfour' }),
      entry(2, { role: 'command_output', text: '' }),
      entry(3, { role: 'notice', text: 'The result body', notice: { status: 'completed', summary: 'Agent done', taskId: null, toolUses: 33, durationMs: 555_586 } }),
    ]));
    expect(texts()).toEqual(expect.arrayContaining(['! make test', 'one\ntwo\nthree', 'Agent done', '33 tools · 9 min']));
    expect(texts().join('\n')).not.toContain('four');
    expect(byTestID('chat-command-output')).toHaveLength(1);
    await act(async () => {
      renderer.root.find((node) => node.props.accessibilityLabel === 'Command output' && typeof node.props.onAccessibilityTap === 'function')
        .props.onAccessibilityTap();
    });
    expect(texts()).toContain('one\ntwo\nthree\nfour');
    await act(async () => {
      renderer.root.find((node) => node.props.accessibilityLabel === 'Command output' && typeof node.props.onAccessibilityTap === 'function')
        .props.onAccessibilityTap();
    });
    expect(texts()).toContain('one\ntwo\nthree');
    expect(texts().join('\n')).not.toContain('four');
    expect(texts()).not.toContain('The result body');
    await press('Agent done, 33 tools · 9 min');
    expect(texts()).toContain('The result body');
  });

  describe('with a run of tool calls', () => {
    const run = conversation([
      entry(0, { role: 'user', text: 'Go' }),
      entry(1, { role: 'tool_call', tool: 'Read', call: 'a', text: '{"file_path":"/x/one.ts"}' }),
      entry(2, { role: 'tool_result', call: 'a', text: 'ONE' }),
      entry(3, { role: 'tool_call', tool: 'Read', call: 'b', text: '{"file_path":"/x/two.ts"}' }),
      entry(4, { role: 'tool_result', call: 'b', text: 'TWO' }),
      entry(5, { role: 'tool_call', tool: 'Bash', call: 'c', text: '{"command":"make"}' }),
    ]);

    it('folds the run into one closed row, and a tap lists its tool rows, each of which still opens on its own', async () => {
      await mountAll(run);
      expect(texts()).toEqual(expect.arrayContaining(['Used 2 tools, now using Bash', 'make']));
      expect(texts()).not.toContain('one.ts');
      await press('Used 2 tools, now using Bash, make');
      await frames(12);
      expect(texts()).toEqual(expect.arrayContaining(['Read', '/x/one.ts', '/x/two.ts']));
      expect(texts()).not.toContain('ONE');
      await press('Read /x/one.ts, 3 B');
      expect(texts()).toContain('ONE');
    });

    it('keeps a group open while its run grows', async () => {
      await mountAll(run);
      await press('Used 2 tools, now using Bash, make');
      const more = conversation([
        ...run.entries,
        entry(6, { role: 'tool_result', call: 'c', text: 'DONE' }),
        entry(7, { role: 'tool_call', tool: 'Edit', call: 'd', text: '{"file_path":"/x/three.ts"}' }),
      ]);
      await act(async () => renderer.update(
        <Chat
          scrollKey="k" conversation={more} statusSince={systemClock.now()} palette={palette} appearance="dark"
          swipe={swipe} width={400} shown read={null} onOpenThread={() => {}} onLink={() => {}}
        />,
      ));
      await frames(12);
      expect(texts()).toEqual(expect.arrayContaining(['Used 3 tools, now using Edit', '/x/one.ts', '/x/three.ts']));
    });
  });

  it('writes no Entry text to the Log', async () => {
    await mountAll(conversation([entry(0, { text: SENTINEL }), entry(1, { role: 'tool_call', tool: 'Bash', call: 'x', text: SENTINEL })]));
    expect(texts().join('\n')).toContain(SENTINEL);
    expect(recorded.join('\n')).not.toContain(SENTINEL);
  });
});

/** A promise the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

/** The wire shape of Entries `from`…`to`, as the Host sends them. */
const wire = (from: number, to: number, text = (i: number) => `entry ${i}`) => ({
  entries: Array.from({ length: to - from + 1 }, (_, i) => ({ ...entry(from + i), text: text(from + i) })),
});

describe('the Chat View reads from the Host', () => {
  /**
   * The Chat View as the Terminal Screen draws it: its `onOlder` goes to the
   * held state, as the feed's `addOlder` does, and a `head` reset gives it a
   * new conversation.
   */
  const screen: { reset: React.Dispatch<React.SetStateAction<ConversationState>> } = { reset: () => {} };
  const reset: typeof screen.reset = (next) => screen.reset(next);
  let opened: unknown[];
  function Screen({ start, fake, native = false }: { start: ConversationState; fake: ReturnType<typeof fakeHostServer>; native?: boolean }) {
    const [state, setState] = useState(start);
    useEffect(() => { screen.reset = setState; }, [setState]);
    return (
      <Chat
        scrollKey="k" conversation={state} statusSince={systemClock.now()} palette={palette} appearance="dark"
        swipe={null} width={400} shown read={entryReader(fake.server)} nativeChosen={native}
        onOlder={(id, older) => setState((was) => withOlderEntries(was, id, older))}
        onOpenThread={(thread) => opened.push(thread)} onLink={() => {}}
      />
    );
  }
  const mountScreen = async (start: ConversationState, native = false) => {
    const fake = fakeHostServer();
    opened = [];
    await act(async () => { renderer = create(<Screen start={start} fake={fake} native={native} />); });
    await frames(12);
    return fake;
  };
  /** The top of the inverted list: what a scroll to the oldest row reaches. */
  const reachTop = () => act(async () => { renderer.root.findByType(FlatList).props.onEndReached(); });
  const newest = (from: number) => conversation(Array.from({ length: 10 }, (_, i) => entry(from + i)), { count: from + 10 });

  it('reads the page by conversation id and draws the older Entries with their turn line', async () => {
    const state = newest(790);
    const fake = await mountScreen({ ...state, entries: state.entries.map((entry) => ({ ...entry, turn: 2 })) });
    const page = deferred<unknown>();
    fake.on.conversation_entries = () => page.promise;
    await reachTop();
    expect(fake.requests).toEqual([{ conversation_entries: { conversation: 'c1', from: 590, to: 789 } }]);
    await afterHalfSecond();
    expect(byTestID('notice-wait')).toHaveLength(1);
    expect(texts()).toContain('Loading earlier messages…');
    const started = new Date(2026, 11, 3, 18, 26, 28).toISOString();
    const ended = new Date(2026, 11, 3, 18, 27).toISOString();
    await act(async () => page.resolve({ ...wire(590, 789), turns: [{ turn: 1, started, ended, end: 'done', duration_ms: 32_000 }] }));
    await afterHalfSecond();
    expect(byTestID('notice-wait')).toHaveLength(0);
    await reachTop();
    await frames(12);
    expect(texts()).toContain('entry 789');
    expect(texts()).toContain('Worked 32 s · 18:27');
  });

  it('reads the page before the first Entry when the native list nears its top, and sends its rows to native', async () => {
    const fake = await mountScreen(newest(790), true);
    fake.on.conversation_entries = () => wire(590, 789);
    await fromNative({ type: 'topReached' });
    expect(fake.requests).toEqual([{ conversation_entries: { conversation: 'c1', from: 590, to: 789 } }]);
    await afterHalfSecond();
    expect(JSON.parse(nativeList().props.batch).order[0].key).toBe('entry 590');
  });

  it('counts the rows that came at the bottom as new, and no row of an older page', async () => {
    const fake = await mountScreen(newest(790));
    fake.on.conversation_entries = () => wire(590, 789);
    const scrollTo = (y: number) => act(async () => {
      renderer.root.findByType(FlatList).props.onScroll(scrollEvent(y));
    });
    await scrollTo(600);
    await reachTop();
    expect(byTestID('chat-new')).toHaveLength(0);
    await act(async () => reset((was) => ({ ...was, entries: [...was.entries, entry(800)], count: 801 })));
    expect(texts()).toContain('↓ 1 new');
  });

  it('scrolls to the newest row from a tap on the pill, which goes once the list is there', async () => {
    await mountScreen(newest(790));
    const scrollTo = (y: number) => act(async () => {
      renderer.root.findByType(FlatList).props.onScroll(scrollEvent(y));
    });
    await scrollTo(600);
    await act(async () => reset((was) => ({ ...was, entries: [...was.entries, entry(800)], count: 801 })));
    const toOffset = jest.spyOn(renderer.root.findByType(FlatList).instance as FlatList, 'scrollToOffset').mockImplementation(() => {});
    await press('1 new');
    expect(toOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    await scrollTo(0);
    expect(byTestID('chat-new')).toHaveLength(0);
  });

  describe('with Scroll logging', () => {
    const scrolls = () => recordedWithTag.filter((line) => line.startsWith('scroll '));
    const scrollTo = (y: number) => act(async () => { renderer.root.findByType(FlatList).props.onScroll(scrollEvent(y)); });

    it('records a jump the user did not make', async () => {
      deviceScrollLog().set(true);
      await mountScreen(newest(790));
      await scrollTo(1210);
      await scrollTo(866);

      expect(scrolls().join('\n')).toContain('scroll chat k jump 1210 → 866 (-344)');
    });

    it('records nothing about scrolling while it is off', async () => {
      await mountScreen(newest(790));
      await scrollTo(1210);
      await scrollTo(866);

      expect(scrolls()).toEqual([]);
    });
  });

  it('asks once while a page read runs', async () => {
    const fake = await mountScreen(newest(790));
    fake.on.conversation_entries = () => new Promise(() => {});
    await reachTop();
    await reachTop();
    expect(fake.requests).toHaveLength(1);
  });

  it('stops the page read when a head reset gives a new conversation, and drops its answer', async () => {
    const fake = await mountScreen(newest(790));
    const page = deferred<unknown>();
    fake.on.conversation_entries = () => page.promise;
    await reachTop();
    await act(async () => reset(conversation([entry(0, { text: 'after clear' })], { id: 'c2', count: 1 })));
    expect(fake.cancelled).toEqual([{ conversation_entries: { conversation: 'c1', from: 590, to: 789 } }]);
    await act(async () => page.resolve(wire(590, 789, () => SENTINEL)));
    await frames(12);
    expect(texts()).not.toContain(SENTINEL);
    await afterHalfSecond();
    expect(byTestID('notice-wait')).toHaveLength(0);
  });

  it('says why a page failed and asks again from Try again', async () => {
    const fake = await mountScreen(newest(790));
    fake.on.conversation_entries = () => { throw new HostServerError('failed', 'no such conversation'); };
    await reachTop();
    // The rows held still work, so it is an Event and the chat stays usable under it.
    expect(byTestID('notice-event')).toHaveLength(1);
    expect(byTestID('notice-blocker')).toHaveLength(0);
    expect(byTestID('notice-dimmed')).toHaveLength(0);
    expect(texts()).toContain('entry 799');
    fake.on.conversation_entries = () => wire(590, 789);
    await press('Try again');
    expect(fake.requests).toHaveLength(2);
    await afterHalfSecond();
    expect(byTestID('notice-event')).toHaveLength(0);
  });

  it('asks for nothing when the first Entry held is Entry 0', async () => {
    const fake = await mountScreen(conversation([entry(0), entry(1)]));
    await reachTop();
    expect(fake.requests).toEqual([]);
  });

  const long = conversation([
    entry(0, { role: 'user', text: 'Read the log' }),
    entry(1, { text: `${SENTINEL} cut`, clipped: 400_000 }),
  ]);

  it('opens the sheet from Show all with its progress line in the render of the tap, then the whole text', async () => {
    const fake = await mountScreen(long);
    const whole = deferred<unknown>();
    fake.on.conversation_entries = () => whole.promise;
    await press('Show all · 391 KB');
    expect(fake.requests).toEqual([{ conversation_entries: { conversation: 'c1', index: 1, whole: true } }]);
    expect(byTestID('whole-entry-sheet')).toHaveLength(1);
    await afterHalfSecond();
    expect(byTestID('notice-wait')).toHaveLength(1);
    await act(async () => whole.resolve({ entries: [{ ...entry(1), text: `${SENTINEL} whole text` }] }));
    await afterHalfSecond();
    expect(byTestID('notice-wait')).toHaveLength(0);
    expect(sheetText()).toBe(`${SENTINEL} whole text`);
    await press('Copy');
    expect(copied).toEqual([`${SENTINEL} whole text`]);
    expect(recorded.join('\n')).not.toContain(SENTINEL);
  });

  it('says why the whole text failed, asks again from Try again, and closes from Done', async () => {
    const fake = await mountScreen(long);
    fake.on.conversation_entries = () => { throw new HostServerError('failed', 'no such Entry'); };
    await press('Show all · 391 KB');
    expect(texts()).toContain('Try again');
    fake.on.conversation_entries = () => ({ entries: [{ ...entry(1), text: 'the whole text' }] });
    await press('Try again');
    expect(fake.requests).toHaveLength(2);
    expect(sheetText()).toBe('the whole text');
    await press('Done');
    expect(byTestID('whole-entry-sheet')).toHaveLength(0);
  });

  it('says so when the whole text is over what the Host sends', async () => {
    const fake = await mountScreen(long);
    fake.on.conversation_entries = () => ({ entries: [{ ...entry(1), text: 'the first 8 MiB', clipped: 9 * 1024 * 1024 }] });
    await press('Show all · 391 KB');
    expect(texts()).toContain('Too long to show on the phone · 9.0 MB in all. Open the Terminal View for the rest.');
  });

  it("opens a sub-agent's chat from its row", async () => {
    const thread = { id: 'sub-1', kind: 'claude', title: 'Find the flaky test' };
    await mountScreen(conversation([
      entry(0, { role: 'tool_call', tool: 'Agent', call: 't1', text: '{"subagent_type":"Explore","prompt":"look"}', threads: [thread] }),
      entry(1, { role: 'tool_result', call: 't1', text: 'done\n<usage>subagent_tokens: 10\ntool_uses: 38\nduration_ms: 5</usage>' }),
    ]));
    const row = byTestID('chat-thread-row')[0]!;
    expect(row.props.accessibilityLabel).toBe('Agent · Explore, Find the flaky test, 38 tool calls');
    await press('Agent · Explore, Find the flaky test, 38 tool calls');
    expect(opened).toEqual([thread]);
  });

  it('opens each sub-agent of a call that started several as its own Thread', async () => {
    const one = { id: 'store-reader', kind: 'membr', title: 'store-reader' };
    const two = { id: 'log-reader', kind: 'membr', title: 'log-reader' };
    await mountScreen(conversation([entry(0, { role: 'tool_call', tool: 'spawn', call: 't1', text: '{}', threads: [one, two] })], { agent: 'membr' }));
    // The list is inverted: the row at the bottom of the screen comes first.
    expect(byTestID('chat-thread-row').map((row) => row.props.accessibilityLabel)).toEqual(['spawn · log-reader', 'spawn · store-reader']);
    await press('spawn · log-reader');
    await press('spawn · store-reader');
    expect(opened).toEqual([two, one]);
  });

  it("shows the reason in place of the chat while the Agent's Chat Adapter cannot run, and the chat again once it runs", async () => {
    const held = conversation([entry(0, { role: 'user', text: 'what is on today?' })], { agent: 'membr', id: 'm-1' });
    await mountScreen({ ...held, adapterFailure: { reason: 'The Adapter exited with status 1: boom', restarts: true } });
    expect(texts()).toEqual(expect.arrayContaining(['The Adapter exited with status 1: boom', 'Restarting…']));
    expect(byTestID('notice-blocker').length).toBeGreaterThan(0);
    // The chat needs the Adapter, so the Blocker locks it.
    expect(byTestID('notice-dimmed')).toHaveLength(1);
    await act(async () => { reset(held); });
    await frames(12);
    await afterHalfSecond();
    expect(byTestID('notice-blocker')).toHaveLength(0);
    expect(byTestID('notice-dimmed')).toHaveLength(0);
    expect(texts()).toContain('what is on today?');
  });
});

describe('the sub-agents that work, as the Host lists them', () => {
  const thread = (id: string) => ({ id, kind: 'claude', title: `Task ${id}` });
  const launch = (index: number, id: string) => [
    entry(index, { role: 'tool_call', tool: 'Agent', call: `c-${id}`, text: '{"subagent_type":"Explore"}', threads: [thread(id)] }),
    entry(index + 1, { role: 'tool_result', call: `c-${id}`, text: 'Async agent launched successfully.' }),
  ];
  const notice = (index: number, id: string) => entry(index, {
    role: 'notice', text: 'r', notice: { status: 'completed', summary: 'Agent done', taskId: id, toolUses: 33, durationMs: 555_586 },
  });
  const sub = (id: string, over: Partial<Subagent> = {}): Subagent => ({
    thread: id, parent: null, title: `Task ${id}`, name: 'Explore', running: true, tools: 0, now: null, ...over,
  });
  let opened: unknown[];
  const tap = (id: string, nth = 0) => act(async () => {
    renderer.root.findAll((node) => node.props.testID === id && typeof node.props.onPress === 'function')[nth]!.props.onPress();
  });
  const mountWith = async (state: ConversationState) => {
    opened = [];
    await act(async () => {
      renderer = create(
        <Chat
          scrollKey="k" conversation={state} statusSince={systemClock.now()} palette={palette} appearance="dark"
          swipe={null} width={400} shown read={null} onOpenThread={(t) => opened.push(t)} onLink={() => {}}
        />,
      );
    });
    await frames(12);
  };
  const statusLabel = () => byTestID('chat-status')[0]!.props.accessibilityLabel as string;
  const three = conversation([...launch(0, 'a'), ...launch(2, 'b'), ...launch(4, 'c')], {
    subagents: [
      sub('a', { tools: 12, now: { tool: 'Bash', summary: 'make test' } }), sub('b', { tools: 3 }), sub('c', { tools: 30 }),
    ],
  });

  it('says the count in the Status row, which opens the list, and the row of a thread says what it does', async () => {
    await mountWith(three);
    const status = byTestID('chat-status')[0]!;
    expect(status.props.accessibilityRole).toBe('button');
    expect(statusLabel()).toMatch(/working · .* · 3 sub-agents active$/);
    expect(texts()).toContain('Used 12 tools, now using Bash · make test');
    expect(byTestID('sub-agents-sheet')).toHaveLength(0);

    await tap('chat-status');
    expect(byTestID('sub-agent-row')).toHaveLength(3);
    expect(texts()).toEqual(expect.arrayContaining(['Used 12 tools, now using Bash · make test', 'Used 3 tools']));
  });

  it('opens the sub-agent that is tapped, once the sheet is gone', async () => {
    await mountWith(three);
    await tap('chat-status');
    await tap('sub-agent-row', 1);
    expect(byTestID('sub-agents-sheet')).toHaveLength(0);
    await act(async () => renderer.root.findByProps({ presentationStyle: 'pageSheet', animationType: 'slide' }).props.onDismiss?.());
    expect(opened).toEqual([thread('b')]);
  });

  it('counts a nested running sub-agent, and lists it under its parent, which is dimmed when it does not run', async () => {
    await mountWith(conversation([...launch(0, 'a'), notice(2, 'a')], {
      subagents: [sub('a', { running: false }), sub('n', { parent: 'a', title: 'Read the parser tests', name: 'general-purpose' })],
    }));
    expect(statusLabel()).toMatch(/· 1 sub-agent active$/);
    await tap('chat-status');
    expect(byTestID('sub-agent-row').map((row) => row.props.accessibilityLabel))
      .toEqual(['Explore, Task a', 'general-purpose, Read the parser tests, working']);
    const [parent, nested] = byTestID('sub-agent-row');
    expect(parent!.props.style).toContainEqual(expect.objectContaining({ marginLeft: 0 }));
    expect(nested!.props.style).toContainEqual(expect.objectContaining({ marginLeft: 16 }));
    // A nested sub-agent opens as a thread of the Pane's Agent kind.
    await tap('sub-agent-row', 1);
    await act(async () => renderer.root.findByProps({ presentationStyle: 'pageSheet', animationType: 'slide' }).props.onDismiss?.());
    expect(opened).toEqual([{ id: 'n', kind: 'claude', title: 'Read the parser tests' }]);
  });

  it('counts a sub-agent that woke after its notice, and its row says it works', async () => {
    await mountWith(conversation([...launch(0, 'a'), notice(2, 'a')], { subagents: [sub('a', { tools: 34, now: { tool: 'Read', summary: 'a.ts' } })] }));
    expect(statusLabel()).toMatch(/· 1 sub-agent active$/);
    // The notice's usage stays on the notice's own row, and the thread row says what the sub-agent does now.
    expect(byTestID('chat-thread-row')[0]!.props.accessibilityLabel).toBe('Agent · Explore, Task a, Used 34 tools, now using Read · a.ts');
  });

  it('counts one less when the list says a sub-agent stopped, and shows the usage of its notice on its row', async () => {
    await mountWith({ ...three, entries: [...three.entries, notice(6, 'c')], subagents: [three.subagents![0]!, three.subagents![1]!, sub('c', { running: false })] });
    expect(statusLabel()).toMatch(/2 sub-agents active$/);
    expect(texts()).toContain('33 tools · 9 min');
  });

  it('shows no count and no running row with no list from the Host, whatever the Entries say', async () => {
    await mountWith(conversation([entry(0, { role: 'tool_call', tool: 'Agent', call: 'c-a', text: '{"subagent_type":"Explore"}', threads: [thread('a')] })]));
    const status = byTestID('chat-status')[0]!;
    expect(status.props.accessibilityRole).toBeUndefined();
    expect(texts().join(' ')).not.toContain('sub-agent');
    expect(texts()).not.toContain('working');
  });
});

describe("the Chat View's Pending Messages", () => {
  /** The Terminal Screen's path: the Composer keeps the Pane's Pending Messages, and the Chat View draws them after the Entries. */
  function Screen({ composer, state }: { composer: Composer; state: ConversationState }) {
    const pending = usePendingMessages(composer, '%1', state);
    return (
      <Chat
        scrollKey="pending" conversation={state} pending={pending} statusSince={null} palette={palette} appearance="dark"
        swipe={swipe} width={400} shown read={null} onOpenThread={() => {}} onLink={() => {}}
      />
    );
  }

  it('shows the sent text at once, says when it is sent, and gives its place to the user Entry that the Agent writes', async () => {
    const delivered: MessageId[] = [];
    const composer = createComposer(() => ({ upload: async () => '', deliver: (_text, id) => { delivered.push(id); }, say: async () => null }));
    const before = conversation([entry(0, { role: 'user', text: 'Fix the test' }), entry(1, { text: 'Done.' })]);
    await act(async () => { renderer = create(<Screen composer={composer} state={before} />); });
    await frames(12);
    composer.edit('%1', 'Now run it again');
    await act(async () => { await composer.send('%1', before); });
    expect(texts()).toEqual(expect.arrayContaining(['Now run it again', 'Sending…']));
    expect(byTestID('chat-pending')).toHaveLength(1);

    await act(async () => composer.settle('%1', delivered[0]!, { kind: 'delivered' }));
    expect(texts()).toContain('Sent · waiting for Claude Code');

    const answered = conversation([...before.entries, entry(2, { role: 'user', text: 'Now run it again, please', turn: 2 })]);
    await act(async () => renderer.update(<Screen composer={composer} state={answered} />));
    expect(byTestID('chat-pending')).toHaveLength(0);
    expect(texts()).toContain('Now run it again, please');
    expect(composer.pending('%1')).toEqual([]);
  });
});

describe('a link in the text of an Entry', () => {
  const mountWithLinks = async (state: ConversationState, onLink: (url: string) => void) => {
    await act(async () => {
      renderer = create(
        <Chat
          scrollKey="k" conversation={state} statusSince={null} palette={palette} appearance="dark"
          swipe={swipe} width={400} shown read={null} onOpenThread={() => {}} onLink={onLink}
        />,
      );
    });
    await frames(12);
  };
  /** The tappable piece of text with these words, as a finger meets it. */
  const linkText = (words: string) => renderer.root.find((node) => node.props.children === words && typeof node.props.onPress === 'function');

  it('opens a bare URL in a user bubble, without the full stop that ends the sentence', async () => {
    const opened: string[] = [];
    await mountWithLinks(conversation([entry(0, { role: 'user', text: 'Open http://localhost:5173/app. Thanks' })]), (url) => opened.push(url));
    await act(async () => linkText('http://localhost:5173/app').props.onPress());
    expect(opened).toEqual(['http://localhost:5173/app']);
    expect(texts()).toContain('Open http://localhost:5173/app. Thanks');
  });

  it('opens a URL that a command printed', async () => {
    const opened: string[] = [];
    await mountWithLinks(
      conversation([entry(0, { role: 'command_output', text: 'Local: https://example.dev/x' })]),
      (url) => opened.push(url),
    );
    await act(async () => linkText('https://example.dev/x').props.onPress());
    expect(opened).toEqual(['https://example.dev/x']);
  });

  it('opens a markdown link of an Agent answer', async () => {
    const opened: string[] = [];
    await mountWithLinks(conversation([entry(0, { text: 'See [the PR](https://github.com/a/b/pull/1)' })]), (url) => opened.push(url));
    await act(async () => renderer.root.find((node) => node.props.children?.includes?.('the PR') && typeof node.props.onPress === 'function').props.onPress());
    expect(opened).toEqual(['https://github.com/a/b/pull/1']);
  });
});
