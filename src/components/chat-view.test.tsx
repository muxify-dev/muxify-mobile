import React, { useEffect, useState, type ComponentProps } from 'react';
import { act, create, type ReactTestRenderer, type ReactTestRendererNode } from 'react-test-renderer';
import { StyleSheet } from 'react-native';

import type { LinkAction, RowBatch, RowStamp, WireRow } from '@/chat/chat-list-contract';
import type { BackgroundTask, ConversationEntries, Entry, Subagent } from '@/chat/conversation';
import { emptyConversation, withOlderEntries, type ConversationState } from '@/chat/conversation-store';
import { entryReader } from '@/ssh/entry-reader';
import type { PaneSwipe } from '@/hooks/use-pane-swipe';
import { systemClock } from '@/lib/clock';
import type { TestClock } from '@/lib/test-clock';

import { deviceScrollLog } from '@/diagnostics/device-scroll-log';
import { HostServerError } from '@/ssh/host-server-channel';
import { fakeHostServer } from '@/test-support/fake-host-server';

import { createComposer, type Composer } from '@/composer/composer';
import { usePendingMessages } from '@/hooks/use-pending-messages';
import type { MessageId } from '@/outbox/key-lane';

import { ChatView, useChatNotices, type ChatViewProps } from './chat-view';
import { ReactSheet } from './react-sheet';
import { CHAT_TITLE, HeaderTitleButton } from './terminal-header';
import { TerminalResultSheet } from './terminal-result';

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
/** The Notes and the Event titles that the view raised on its screen. */
const told: string[] = [];
const RAISE = { tell: (title: string) => { told.push(title); }, fail: ({ title }: { title: string }) => { told.push(title); } };
jest.mock('@/settings/settings-context', () => ({
  useSettings: () => ({
    palette: jest.requireActual('@/constants/app-theme').CHROME, appearance: 'dark',
    sheetPalette: jest.requireActual('@/constants/app-theme').SHEET_COLOURS,
  }),
}));
// The system sheet shows its content while it is presented.
jest.mock('./react-sheet', () => ({
  ReactSheet: ({ isPresented, children }: { isPresented: boolean; children: unknown }) => (isPresented ? children : null),
}));
// The layers of the screen and of the sheet time their Waits with the Clock, so a test moves it by hand.
jest.mock('@/lib/clock', () => ({
  ...jest.requireActual('@/lib/clock'),
  systemClock: jest.requireActual('@/lib/test-clock').createTestClock(Date.now()),
}));
jest.mock('./presence', () => ({ Presence: ({ shown, children }: { shown: boolean; children: unknown }) => (shown ? children : null) }));
jest.mock('expo-glass-effect', () => ({ GlassView: 'GlassView', isGlassEffectAPIAvailable: () => false }));
jest.mock('@expo/ui/swift-ui', () => (require('@/test-support/native-elements') as typeof import('@/test-support/native-elements')).mockNativeElements());
jest.mock('@expo/ui/swift-ui/modifiers', () => new Proxy({}, { get: (_, name) => (value: unknown) => ({ name, value }) }));
// The native list (ADR 0072) as JS sees it: each batch it got, and each scroll to the bottom that JS asked of it.
const mockBatches: string[] = [];
const mockToBottom: boolean[] = [];
jest.mock('expo', () => {
  const { createElement, useImperativeHandle } = jest.requireActual('react');
  return {
    ...jest.requireActual('expo'),
    requireNativeView: () => function NativeChatList({ ref, ...props }: { ref?: unknown; batch: string; children?: unknown }) {
      useImperativeHandle(ref, () => ({ scrollToBottom: async (animated: boolean) => { mockToBottom.push(animated); } }));
      if (props.batch !== '' && mockBatches.at(-1) !== props.batch) mockBatches.push(props.batch);
      return createElement('NativeChatList', props, props.children);
    },
  };
});
// The Composer's native module: each moment the Chat View asks it to say who holds the keys.
const mockKeysSaid: string[] = [];
jest.mock('@/composer/say-keys', () => ({ sayComposerKeys: (why: string) => mockKeysSaid.push(why) }));
jest.mock('expo-router', () => ({
  Stack: { ...jest.requireActual('@/test-support/toolbar').mockStack.Stack, Title: ({ children }: { children: unknown }) => children },
}));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'View' }, useAnimatedStyle: () => ({}) }));

const swipe = { offset: { get: () => 0 }, swipes: false, isTransitioning: () => false, drag() {}, swipe() {}, cancel() {} } as unknown as PaneSwipe;

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null, ...over,
});
const conversation = (entries: Entry[], over: Partial<ConversationState> = {}): ConversationState => ({
  ...emptyConversation, id: 'c1', agent: 'claude', status: 'working', count: entries.length, entries, ...over,
});

const LEAVE = { label: 'Show Terminal', onPress: () => {} };

function Chat({ onOlder = () => {}, ...props }: Omit<ChatViewProps, 'chat'> & { onOlder?: (id: string, older: ConversationEntries) => void }) {
  const chat = useChatNotices({
    chatKey: props.scrollKey, shown: props.shown, conversation: props.conversation, pending: props.pending, start: props.start, read: props.read,
    onOlder, onLeave: LEAVE,
  });
  // The screen's part: its title says the chat's status, and its sheet gives the reason of a chat that stopped.
  return (
    <>
      <HeaderTitleButton title={{ kind: 'session', session: 'work', program: 'claude', notice: chat.status }} colors={CHAT_TITLE} onTitle={() => {}} />
      <ChatView {...props} chat={chat} />
      <TerminalResultSheet {...chat.stopped} />
    </>
  );
}
let renderer: ReactTestRenderer;
const mount = (
  state: ConversationState | null, shown = true, statusSince: number | null = systemClock.now() - 2 * 60_000,
  extra: Partial<ComponentProps<typeof Chat>> = {},
) => act(async () => {
  mockBatches.length = 0;
  renderer = create(
    <Chat
      scrollKey="k" conversation={state} statusSince={statusSince} appearance="dark"
      swipe={swipe} width={400} barHeight={0} shown={shown} read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={RAISE} {...extra}
    />,
  );
});
/** The Sub-agents sheet says it is gone from the screen, as the system sheet does at the end of its close. */
const dismissed = () => renderer.root.findAllByType(ReactSheet).find((sheet) => sheet.props.onDismissed !== undefined)!.props.onDismissed();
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
/** The message in the title, or null while the title shows the Pane's program. */
const titleSays = () => (byTestID('header-doing')[0]?.props.accessibilityLabel as string | undefined) ?? null;
/** What the view says in place of the rows: the title of its ContentUnavailableView. */
const emptyTitle = () => byTestID('chat-empty').map((node) => node.props.title as string).join('');
const sheetText = () => byTestID('whole-entry-piece').map((node) => node.props.value).join('');
const press = (label: string) => act(async () => {
  renderer.root.find((node) => (node.props.accessibilityLabel ?? node.props.label) === label && typeof node.props.onPress === 'function').props.onPress();
});
/** The native list (ADR 0072), and an event that it sends. */
const nativeList = () => renderer.root.find((node) => typeof node.props.onChatListEvent === 'function' && typeof node.type !== 'string');
const fromNative = (event: unknown) => act(async () => { nativeList().props.onChatListEvent({ nativeEvent: event }); });
/** Whether the node with the test id is in the native list's Bottom Slot. */
const inSlot = (id: string) => nativeList().findAll((node) => node.props.testID === id).length > 0;
/** The rows that native draws now, oldest first: the order of the last batch, with the content that each batch carried. */
function drawn(): WireRow[] {
  const held = new Map<string, WireRow>();
  let order: RowStamp[] = [];
  for (const json of mockBatches) {
    const batch = JSON.parse(json) as RowBatch;
    for (const row of batch.rows) held.set(`${row.key} ${row.rev}`, row);
    order = batch.order;
  }
  return order.map((stamp) => held.get(`${stamp.key} ${stamp.rev}`)!);
}
/** The words that a row's cell draws: its texts, with the spans of a text joined. */
function words(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const spans = value.every((one) => typeof one === 'object' && one !== null && 'text' in one && typeof one.text === 'string');
    return value.map(words).join(spans ? '' : ' ');
  }
  if (typeof value !== 'object' || value === null) return '';
  return Object.entries(value).filter(([name]) => name !== 'kind' && name !== 'key' && name !== 'link').map(([, one]) => words(one)).filter((part) => part !== '').join(' ');
}
/** The words of every row that native draws. */
const said = () => drawn().map(words).join('\n');
/** The key of the first drawn row that `is` picks. */
const keyOf = (is: (row: WireRow) => boolean) => drawn().find(is)!.key;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  recorded.length = 0;
  deviceScrollLog().set(false);
  recordedWithTag.length = 0;
  copied.length = 0;
  told.length = 0;
  mockBatches.length = 0;
  mockToBottom.length = 0;
  mockKeysSaid.length = 0;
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

  it('sends the rows, a marker line and a closed tool row with its summary and size to native, and draws the Status row in its Bottom Slot', async () => {
    await mount(tools);
    expect(drawn().map((row) => row.kind)).toEqual(['user', 'marker', 'assistant', 'tool']);
    expect(said()).toEqual(['Fix the test', 'resumed', 'I will run it.', 'Bash go test ./... 8.0 KB'].join('\n'));
    expect(inSlot('chat-status')).toBe(true);
    expect(texts()).toContain('Claude Code · working · 2 min ago');
    expect(emptyTitle()).toBe('');
  });

  it('opens a tool row on a tap and sends its input and result', async () => {
    await mount(tools);
    await fromNative({ type: 'toggle', key: keyOf((row) => row.kind === 'tool') });
    expect(said()).toContain('{"command":"go test ./..."}');
    expect(said()).toContain('FAIL parser');
  });

  it('says that no turn came yet when the Agent has no Status, and that nothing was said for no Entries', async () => {
    await mount(conversation([], { status: null }));
    expect(texts()).toContain('No turn yet');
    expect(emptyTitle()).toBe('Nothing said yet');
  });

  it('says in the title that the chat loads while the head says there are Entries and none came', async () => {
    await mount(conversation([], { count: 40 }));
    await afterHalfSecond();
    expect(texts()).toContain('Loading chat…');
  });

  it('says in the title that the chat loads, and no "Nothing said yet", before the feed of an Agent\'s Pane answers', async () => {
    await mount(null, true, null);
    await afterHalfSecond();
    expect(texts()).toContain('Loading chat…');
    expect(emptyTitle()).toBe('');
  });

  it('says "Starting <Agent>…" in its Bottom Slot while the Agent starts', async () => {
    await mount(null, true, null, { start: { agent: 'claude', since: null } });
    expect(inSlot('chat-starting')).toBe(true);
    expect(texts()).toContain('Starting Claude Code…');
  });

  it('says "Nothing said yet" in its Bottom Slot for a chat with no row', async () => {
    await mount(conversation([], { id: null, agent: 'codex', status: null }), true, null);
    expect(nativeList().findAll((node) => node.props.title === 'Nothing said yet')).not.toHaveLength(0);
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
      expect(emptyTitle()).toBe('');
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
      expect(emptyTitle()).toBe('Nothing said yet');
      expect(texts().join(' ')).not.toContain('Starting');
    });
  });

  it('stays mounted and unseen while the Terminal View shows', async () => {
    await mount(tools, false);
    const view = renderer.root.find((node) => node.props.testID === 'chat-view');
    expect(view.props.pointerEvents).toBe('none');
    expect(view.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('runs up under the bar, with its first row and its empty state below the bar (ADR 0097)', async () => {
    await act(async () => {
      renderer = create(
        <Chat
          scrollKey="k" conversation={conversation([])} statusSince={null} appearance="dark"
          swipe={null} width={400} barHeight={100} shown read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
        />,
      );
    });
    const view = renderer.root.find((node) => node.props.testID === 'chat-view');
    expect(StyleSheet.flatten(view.props.style)).toMatchObject({ top: -100 });
    const list = renderer.root.find((node) => String(node.type) === 'NativeChatList');
    expect(list.props).toMatchObject({ topInset: 100, shown: true });
    const slot = list.findAll((node) => typeof node.type === 'string' && node.props.collapsable === false)[0]!;
    expect(StyleSheet.flatten(slot.props.style)).toMatchObject({ paddingTop: 108 });
  });

  it('sends harness Entries: a command bubble, its output closed after three lines, and a notice that opens to its result', async () => {
    await mount(conversation([
      entry(0, { role: 'command', text: '! make test' }),
      entry(1, { role: 'command_output', text: 'one\ntwo\nthree\nfour' }),
      entry(2, { role: 'command_output', text: '' }),
      entry(3, { role: 'notice', text: 'The result body', notice: { status: 'completed', summary: 'Agent done', taskId: null, toolUses: 33, durationMs: 555_586 } }),
    ]));
    expect(drawn().map((row) => row.kind)).toEqual(['command', 'commandOutput', 'notice']);
    expect(said()).toEqual(['! make test', 'one\ntwo\nthree', 'completed Agent done 33 tools · 9 min'].join('\n'));
    const output = keyOf((row) => row.kind === 'commandOutput');
    await fromNative({ type: 'toggle', key: output });
    expect(said()).toContain('one\ntwo\nthree\nfour');
    await fromNative({ type: 'toggle', key: output });
    expect(said()).not.toContain('four');
    expect(said()).not.toContain('The result body');
    await fromNative({ type: 'toggle', key: keyOf((row) => row.kind === 'notice') });
    expect(said()).toContain('The result body');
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

    const group = () => keyOf((row) => row.kind === 'toolGroup');

    it('folds the run into one closed row, and a tap lists its tool rows, each of which still opens on its own', async () => {
      await mount(run);
      expect(said()).toEqual(['Go', 'Used 2 tools, now using Bash make'].join('\n'));
      await fromNative({ type: 'toggle', key: group() });
      expect(said()).toContain('Read /x/one.ts 3 B');
      expect(said()).toContain('Read /x/two.ts 3 B');
      expect(said()).not.toContain('ONE');
      await fromNative({ type: 'toggle', key: keyOf((row) => row.kind === 'tool' && row.summary === '/x/one.ts') });
      expect(said()).toContain('ONE');
    });

    it('keeps a group open while its run grows', async () => {
      await mount(run);
      await fromNative({ type: 'toggle', key: group() });
      const more = conversation([
        ...run.entries,
        entry(6, { role: 'tool_result', call: 'c', text: 'DONE' }),
        entry(7, { role: 'tool_call', tool: 'Edit', call: 'd', text: '{"file_path":"/x/three.ts"}' }),
      ]);
      await act(async () => renderer.update(
        <Chat
          scrollKey="k" conversation={more} statusSince={systemClock.now()} appearance="dark"
          swipe={swipe} width={400} barHeight={0} shown read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
        />,
      ));
      expect(said()).toContain('Used 3 tools, now using Edit');
      expect(said()).toContain('/x/one.ts');
      expect(said()).toContain('/x/three.ts');
    });
  });

  it('asks the Composer to say who holds the keys when a new row comes, and not for the first rows or the same rows again', async () => {
    const two = conversation([entry(0), entry(1)]);
    const again = (state: ConversationState) => act(async () => renderer.update(
      <Chat
        scrollKey="k" conversation={state} statusSince={systemClock.now()} appearance="dark"
        swipe={swipe} width={400} barHeight={0} shown read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
      />,
    ));
    await mount(two);
    expect(mockKeysSaid).toEqual([]);
    await again(conversation([entry(0), entry(1)]));
    expect(mockKeysSaid).toEqual([]);
    await again(conversation([entry(0), entry(1), entry(2)]));
    expect(mockKeysSaid).toEqual(['new rows']);
  });

  it('writes no Entry text to the Log', async () => {
    await mount(conversation([entry(0, { text: SENTINEL }), entry(1, { role: 'tool_call', tool: 'Bash', call: 'x', text: SENTINEL })]));
    expect(said()).toContain(SENTINEL);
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
  function Screen({ start, fake }: { start: ConversationState; fake: ReturnType<typeof fakeHostServer> }) {
    const [state, setState] = useState(start);
    useEffect(() => { screen.reset = setState; }, [setState]);
    return (
      <Chat
        scrollKey="k" conversation={state} statusSince={systemClock.now()} appearance="dark"
        swipe={null} width={400} barHeight={0} shown read={entryReader(fake.server)}
        onOlder={(id, older) => setState((was) => withOlderEntries(was, id, older))}
        onOpenThread={(thread) => opened.push(thread)} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
      />
    );
  }
  const mountScreen = async (start: ConversationState) => {
    const fake = fakeHostServer();
    opened = [];
    await act(async () => { renderer = create(<Screen start={start} fake={fake} />); });
    return fake;
  };
  /** Native says that the top of the view is near the top of the content (rule 3). */
  const reachTop = () => fromNative({ type: 'topReached' });
  /** Native says where the list is: points from the top of the content, and whether that is the bottom. */
  const scrollTo = async (offset: number, atBottom = false) => {
    await fromNative({ type: 'scroll', offset, content: 5000, viewport: 640 });
    await fromNative({ type: 'atBottom', atBottom });
  };
  const newest = (from: number) => conversation(Array.from({ length: 10 }, (_, i) => entry(from + i)), { count: from + 10 });

  it('reads the page by conversation id and draws the older Entries with their turn line', async () => {
    const state = newest(790);
    const fake = await mountScreen({ ...state, entries: state.entries.map((entry) => ({ ...entry, turn: 2 })) });
    const page = deferred<unknown>();
    fake.on.conversation_entries = () => page.promise;
    await reachTop();
    expect(fake.requests).toEqual([{ conversation_entries: { conversation: 'c1', from: 590, to: 789 } }]);
    await afterHalfSecond();
    expect(texts()).toContain('Loading earlier…');
    const started = new Date(2026, 11, 3, 18, 26, 28).toISOString();
    const ended = new Date(2026, 11, 3, 18, 27).toISOString();
    await act(async () => page.resolve({ ...wire(590, 789), turns: [{ turn: 1, started, ended, end: 'done', duration_ms: 32_000 }] }));
    await afterHalfSecond();
    expect(titleSays()).toBeNull();
    expect(drawn()[0]!.key).toBe('entry 590');
    expect(said()).toContain('entry 789');
    expect(said()).toContain('Worked 32 s · 18:27');
  });

  it('counts the rows that came at the bottom as new, and no row of an older page', async () => {
    const fake = await mountScreen(newest(790));
    fake.on.conversation_entries = () => wire(590, 789);
    await scrollTo(600);
    await reachTop();
    expect(byTestID('chat-new')).toHaveLength(0);
    await act(async () => reset((was) => ({ ...was, entries: [...was.entries, entry(800)], count: 801 })));
    expect(texts()).toContain('↓ 1 new');
  });

  it('scrolls to the newest row from a tap on the pill, which goes once the list is there', async () => {
    await mountScreen(newest(790));
    await scrollTo(600);
    await act(async () => reset((was) => ({ ...was, entries: [...was.entries, entry(800)], count: 801 })));
    await press('1 new');
    expect(mockToBottom).toEqual([true]);
    await scrollTo(4360, true);
    expect(byTestID('chat-new')).toHaveLength(0);
  });

  it('offers the way back to the end off the end, also when nothing new came', async () => {
    await mountScreen(newest(790));
    expect(byTestID('chat-end')).toHaveLength(0);
    await scrollTo(600);
    expect(byTestID('chat-end')).not.toHaveLength(0);
    await press('Jump to the end');
    expect(mockToBottom).toEqual([true]);
    await scrollTo(4360, true);
    expect(byTestID('chat-end')).toHaveLength(0);
  });

  it('grows the way back into the count of new rows when rows come', async () => {
    await mountScreen(newest(790));
    await scrollTo(600);
    await act(async () => reset((was) => ({ ...was, entries: [...was.entries, entry(800)], count: 801 })));
    expect(byTestID('chat-end')).toHaveLength(0);
    expect(texts()).toContain('↓ 1 new');
  });

  describe('with Scroll logging', () => {
    const scrolls = () => recordedWithTag.filter((line) => line.startsWith('scroll '));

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
    expect(said()).not.toContain(SENTINEL);
    await afterHalfSecond();
    expect(titleSays()).toBeNull();
  });

  it('says why a page failed and asks again from Try again', async () => {
    const fake = await mountScreen(newest(790));
    fake.on.conversation_entries = () => { throw new HostServerError('failed', 'no such conversation'); };
    await reachTop();
    expect(titleSays()).toBe('Read failed · Try again');
    expect(byTestID('notice-dimmed')).toHaveLength(0);
    expect(said()).toContain('entry 799');
    fake.on.conversation_entries = () => wire(590, 789);
    await press('Read failed · Try again');
    expect(fake.requests).toHaveLength(2);
    expect(titleSays()).toBe('Trying again…');
    await afterHalfSecond();
    await afterHalfSecond();
    expect(titleSays()).toBeNull();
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
    expect(said()).toContain('Show all · 391 KB');
    await fromNative({ type: 'showAll', entry: 1 });
    expect(fake.requests).toEqual([{ conversation_entries: { conversation: 'c1', index: 1, whole: true } }]);
    expect(byTestID('whole-entry-sheet')).toHaveLength(1);
    await afterHalfSecond();
    expect(byTestID('chat-reading')).toHaveLength(1);
    await act(async () => whole.resolve({ entries: [{ ...entry(1), text: `${SENTINEL} whole text` }] }));
    await afterHalfSecond();
    expect(byTestID('chat-reading')).toHaveLength(0);
    expect(sheetText()).toBe(`${SENTINEL} whole text`);
    await press('Copy');
    expect(copied).toEqual([`${SENTINEL} whole text`]);
    expect(recorded.join('\n')).not.toContain(SENTINEL);
  });

  it('says why the whole text failed, asks again from Try again, and closes from Done', async () => {
    const fake = await mountScreen(long);
    fake.on.conversation_entries = () => { throw new HostServerError('failed', 'no such Entry'); };
    await fromNative({ type: 'showAll', entry: 1 });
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
    await fromNative({ type: 'showAll', entry: 1 });
    expect(texts()).toContain('Too long to show on the phone · 9.0 MB in all. Open the Terminal View for the rest.');
  });

  it('copies a whole message from Copy Message, with a Note', async () => {
    await mountScreen(conversation([entry(0, { role: 'user', text: 'Read the log' }), entry(1, { text: '## Plan\n\n- one\n- two' })]));
    await fromNative({ type: 'entryAction', key: 'entry 1', action: 'copy' });
    expect(copied).toEqual(['## Plan\n\n- one\n- two']);
    expect(told).toEqual(['Message copied']);
  });

  it('reads a cut message whole before Copy Message copies it', async () => {
    const fake = await mountScreen(long);
    fake.on.conversation_entries = () => ({ entries: [{ ...entry(1), text: `${SENTINEL} whole text` }] });
    await fromNative({ type: 'entryAction', key: 'entry 1', action: 'copy' });
    expect(fake.requests).toEqual([{ conversation_entries: { conversation: 'c1', index: 1, whole: true } }]);
    expect(copied).toEqual([`${SENTINEL} whole text`]);
    expect(told).toEqual(['Message copied']);
    expect(recorded.join('\n')).not.toContain(SENTINEL);
  });

  it('says why Copy Message failed when the whole read fails, and copies nothing', async () => {
    const fake = await mountScreen(long);
    fake.on.conversation_entries = () => { throw new HostServerError('failed', 'no such Entry'); };
    await fromNative({ type: 'entryAction', key: 'entry 1', action: 'copy' });
    expect(copied).toEqual([]);
    expect(told).toEqual(['Could not copy the message']);
  });

  it('opens the whole message in the Show all sheet from Select Text', async () => {
    await mountScreen(conversation([entry(0, { role: 'command_output', text: 'line one\nline two' })]));
    await fromNative({ type: 'entryAction', key: 'entry 0', action: 'select' });
    expect(byTestID('whole-entry-sheet')).toHaveLength(1);
    expect(sheetText()).toBe('line one\nline two');
  });

  it('says that a message is gone when its row is no longer held', async () => {
    await mountScreen(conversation([entry(0, { role: 'user', text: 'hi' })]));
    await fromNative({ type: 'entryAction', key: 'entry 7', action: 'copy' });
    await fromNative({ type: 'entryAction', key: 'entry 7', action: 'select' });
    expect(copied).toEqual([]);
    expect(byTestID('whole-entry-sheet')).toHaveLength(0);
    expect(told).toEqual(['The message is gone', 'The message is gone']);
  });

  it("opens a sub-agent's chat from its row", async () => {
    const thread = { id: 'sub-1', kind: 'claude', title: 'Find the flaky test' };
    await mountScreen(conversation([
      entry(0, { role: 'tool_call', tool: 'Agent', call: 't1', text: '{"subagent_type":"Explore","prompt":"look"}', threads: [thread] }),
      entry(1, { role: 'tool_result', call: 't1', text: 'done\n<usage>subagent_tokens: 10\ntool_uses: 38\nduration_ms: 5</usage>' }),
    ]));
    const row = drawn().find((one) => one.kind === 'thread')!;
    expect(words(row)).toBe('Agent · Explore Find the flaky test 38 tool calls');
    await fromNative({ type: 'openThread', key: row.key });
    expect(opened).toEqual([thread]);
  });

  it('opens each sub-agent of a call that started several as its own Thread', async () => {
    const one = { id: 'store-reader', kind: 'membr', title: 'store-reader' };
    const two = { id: 'log-reader', kind: 'membr', title: 'log-reader' };
    await mountScreen(conversation([entry(0, { role: 'tool_call', tool: 'spawn', call: 't1', text: '{}', threads: [one, two] })], { agent: 'membr' }));
    const threads = drawn().filter((row) => row.kind === 'thread');
    expect(threads.map(words)).toEqual(['spawn · store-reader', 'spawn · log-reader']);
    for (const row of threads.reverse()) await fromNative({ type: 'openThread', key: row.key });
    expect(opened).toEqual([two, one]);
  });

  it("keeps the chat readable while the Agent's Chat Adapter cannot run", async () => {
    const held = conversation([entry(0, { role: 'user', text: 'what is on today?' })], { agent: 'membr', id: 'm-1' });
    await mountScreen({ ...held, adapterFailure: { reason: 'The Adapter exited with status 1: boom', restarts: true } });
    expect(titleSays()).toBe('Chat stopped · Review');
    expect(texts().join(' ')).not.toContain('boom');
    await press('Chat stopped · Review');
    expect(texts()).toEqual(expect.arrayContaining(['The Adapter exited with status 1: boom\n\nRestarting…', 'Show Terminal']));
    expect(byTestID('notice-dimmed')).toHaveLength(0);
    expect(said()).toContain('what is on today?');
    await act(async () => { reset(held); });
    await afterHalfSecond();
    expect(titleSays()).toBeNull();
    expect(texts().join(' ')).not.toContain('boom');
    expect(byTestID('notice-dimmed')).toHaveLength(0);
    expect(said()).toContain('what is on today?');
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
    mockBatches.length = 0;
    await act(async () => {
      renderer = create(
        <Chat
          scrollKey="k" conversation={state} statusSince={systemClock.now()} appearance="dark"
          swipe={null} width={400} barHeight={0} shown read={null} onOpenThread={(t) => opened.push(t)} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
        />,
      );
    });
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
    expect(said()).toContain('Used 12 tools, now using Bash · make test');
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
    await act(async () => dismissed());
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
    await act(async () => dismissed());
    expect(opened).toEqual([{ id: 'n', kind: 'claude', title: 'Read the parser tests' }]);
  });

  it('counts a sub-agent that woke after its notice, and its row says it works', async () => {
    await mountWith(conversation([...launch(0, 'a'), notice(2, 'a')], { subagents: [sub('a', { tools: 34, now: { tool: 'Read', summary: 'a.ts' } })] }));
    expect(statusLabel()).toMatch(/· 1 sub-agent active$/);
    // The notice's usage stays on the notice's own row, and the thread row says what the sub-agent does now.
    expect(words(drawn().find((row) => row.kind === 'thread'))).toBe('Agent · Explore Task a Used 34 tools, now using Read · a.ts');
  });

  it('counts one less when the list says a sub-agent stopped, and shows the usage of its notice on its row', async () => {
    await mountWith({ ...three, entries: [...three.entries, notice(6, 'c')], subagents: [three.subagents![0]!, three.subagents![1]!, sub('c', { running: false })] });
    expect(statusLabel()).toMatch(/2 sub-agents active$/);
    expect(said()).toContain('33 tools · 9 min');
  });

  describe('with the background shells and Monitors that run', () => {
    const task = (id: string, over: Partial<BackgroundTask> = {}): BackgroundTask => ({ id, owner: null, kind: 'shell', title: `run ${id}`, ...over });
    const sheetRows = () => renderer.root.findAll((node) => (node.props.testID === 'sub-agent-row' || node.props.testID === 'task-row') && typeof node.type === 'string');
    const rowLabels = () => sheetRows().map((row) => row.props.accessibilityLabel);

    it('counts them apart from the sub-agents in the Status row, and lists each task under its owner', async () => {
      await mountWith(conversation([...launch(0, 'a')], {
        subagents: [sub('a')],
        tasks: [task('s1'), task('s2', { owner: 'a' }), task('m1', { kind: 'monitor', title: 'Watch the log', owner: 'a' })],
      }));
      expect(statusLabel()).toMatch(/working · .* · 1 sub-agent · 2 shells · 1 monitor active$/);
      await tap('chat-status');
      expect(byTestID('sub-agents-sheet')).toHaveLength(1);
      expect(texts()).toEqual(expect.arrayContaining(['1 sub-agent · 2 shells · 1 monitor active', 'shell · run s1', 'shell · run s2', 'monitor · Watch the log']));
      expect(rowLabels()).toEqual(['shell · run s1', 'Explore, Task a, working', 'shell · run s2', 'monitor · Watch the log']);
      const [own, , owned] = sheetRows();
      expect(own!.props.style).toContainEqual(expect.objectContaining({ marginLeft: 0 }));
      expect(owned!.props.style).toContainEqual(expect.objectContaining({ marginLeft: 16 }));
    });

    it('opens nothing from a task row, and the sheet stays', async () => {
      await mountWith(conversation([], { tasks: [task('s1')] }));
      await tap('chat-status');
      expect(rowLabels()).toEqual(['shell · run s1']);
      expect(byTestID('task-row')[0]!.props.onPress).toBeUndefined();
      expect(opened).toEqual([]);
      expect(byTestID('sub-agents-sheet')).toHaveLength(1);
    });

    it('opens the Status row for shells alone, and closes the sheet when the last one ends', async () => {
      const held = conversation([], { tasks: [task('s1')] });
      await mountWith(held);
      expect(byTestID('chat-status')[0]!.props.accessibilityRole).toBe('button');
      expect(statusLabel()).toMatch(/· 1 shell active$/);
      await tap('chat-status');
      expect(byTestID('sub-agents-sheet')).toHaveLength(1);
      await act(async () => renderer.update(
        <Chat
          scrollKey="k" conversation={{ ...held, tasks: [] }} statusSince={systemClock.now()} appearance="dark"
          swipe={null} width={400} barHeight={0} shown read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
        />,
      ));
      expect(byTestID('chat-status')[0]!.props.accessibilityRole).toBeUndefined();
      expect(byTestID('sub-agents-sheet')).toHaveLength(0);
      expect(texts().join(' ')).not.toContain('shell');
    });
  });

  it('shows no count and no running row with no list from the Host, whatever the Entries say', async () => {
    await mountWith(conversation([entry(0, { role: 'tool_call', tool: 'Agent', call: 'c-a', text: '{"subagent_type":"Explore"}', threads: [thread('a')] })]));
    const status = byTestID('chat-status')[0]!;
    expect(status.props.accessibilityRole).toBeUndefined();
    expect(texts().join(' ')).not.toContain('sub-agent');
    expect(drawn().find((row) => row.kind === 'thread')).toMatchObject({ live: null });
  });
});

describe("the Chat View's Pending Messages", () => {
  /** The Terminal Screen's path: the Composer keeps the Pane's Pending Messages, and the Chat View draws them after the Entries. */
  function Screen({ composer, state }: { composer: Composer; state: ConversationState }) {
    const pending = usePendingMessages(composer, '%1', state);
    return (
      <Chat
        scrollKey="pending" conversation={state} pending={pending} statusSince={null} appearance="dark"
        swipe={swipe} width={400} barHeight={0} shown read={null} onOpenThread={() => {}} onLink={() => {}} onLinkAction={() => {}} raise={RAISE}
      />
    );
  }

  it('shows the sent text at once, says when it is sent, and gives its place to the user Entry that the Agent writes', async () => {
    const delivered: MessageId[] = [];
    const composer = createComposer(() => ({ upload: async () => '', deliver: (_text, id) => { delivered.push(id); }, say: () => null }));
    const before = conversation([entry(0, { role: 'user', text: 'Fix the test' }), entry(1, { text: 'Done.' })]);
    await act(async () => { renderer = create(<Screen composer={composer} state={before} />); });
    composer.edit('%1', 'Now run it again');
    await act(async () => { await composer.send('%1', before); });
    expect(drawn().at(-1)).toMatchObject({ kind: 'pending', text: 'Now run it again', line: 'Sending…' });
    // A message the user sent shows, also when they had scrolled up.
    expect(mockToBottom).toEqual([true]);

    await act(async () => composer.settle('%1', delivered[0]!, { kind: 'delivered' }));
    expect(drawn().at(-1)).toMatchObject({ kind: 'pending', line: 'Sent · waiting for Claude Code' });

    const answered = conversation([...before.entries, entry(2, { role: 'user', text: 'Now run it again, please', turn: 2 })]);
    await act(async () => renderer.update(<Screen composer={composer} state={answered} />));
    expect(drawn().map((row) => row.kind)).not.toContain('pending');
    expect(said()).toContain('Now run it again, please');
    expect(composer.pending('%1')).toEqual([]);
  });
});

describe('a link in the text of an Entry', () => {
  const mountWithLinks = async (state: ConversationState, onLink: (url: string) => void, onLinkAction: (url: string, action: LinkAction) => void = () => {}) => {
    await act(async () => {
      renderer = create(
        <Chat
          scrollKey="k" conversation={state} statusSince={null} appearance="dark"
          swipe={swipe} width={400} barHeight={0} shown read={null} onOpenThread={() => {}} onLink={onLink} onLinkAction={onLinkAction} raise={RAISE}
        />,
      );
    });
  };
  /** The links of the drawn rows' spans, as native sends them back on a tap. */
  const links = () => JSON.stringify(drawn()).match(/"link":"[^"]*"/g)?.map((one) => one.slice(8, -1)) ?? [];
  const tapLinks = async () => { for (const url of links()) await fromNative({ type: 'link', url }); };

  it('opens a bare URL in a user bubble, without the full stop that ends the sentence', async () => {
    const opened: string[] = [];
    await mountWithLinks(conversation([entry(0, { role: 'user', text: 'Open http://localhost:5173/app. Thanks' })]), (url) => opened.push(url));
    await tapLinks();
    expect(opened).toEqual(['http://localhost:5173/app']);
    expect(said()).toBe('Open http://localhost:5173/app. Thanks');
  });

  it('gives an item of a link menu to onLinkAction, and opens nothing', async () => {
    const opened: string[] = [];
    const acted: string[] = [];
    await mountWithLinks(
      conversation([entry(0, { role: 'user', text: 'See https://example.com' })]),
      (url) => opened.push(url),
      (url, action) => acted.push(`${action} ${url}`),
    );
    await fromNative({ type: 'linkAction', url: 'https://example.com', action: 'copy' });
    await fromNative({ type: 'linkAction', url: 'https://example.com', action: 'safari' });
    expect(acted).toEqual(['copy https://example.com', 'safari https://example.com']);
    expect(opened).toEqual([]);
  });

  it('opens a URL that a command printed', async () => {
    const opened: string[] = [];
    await mountWithLinks(
      conversation([entry(0, { role: 'command_output', text: 'Local: https://example.dev/x' })]),
      (url) => opened.push(url),
    );
    await tapLinks();
    expect(opened).toEqual(['https://example.dev/x']);
  });

  it('opens a markdown link of an Agent answer', async () => {
    const opened: string[] = [];
    await mountWithLinks(conversation([entry(0, { text: 'See [the PR](https://github.com/a/b/pull/1)' })]), (url) => opened.push(url));
    await tapLinks();
    expect(opened).toEqual(['https://github.com/a/b/pull/1']);
  });
});
