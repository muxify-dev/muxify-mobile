import { chatEngine } from './chat-list-engine';
import type { ChatRow } from './chat-rows';
import type { Entry } from './conversation';

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null, ...over,
});
const user = (text: string, over: Partial<Entry> = {}): ChatRow => ({ kind: 'user', key: `entry ${text}`, entry: entry(0, { role: 'user', text, ...over }) });
const assistant = (text: string): ChatRow => ({ kind: 'assistant', key: `entry ${text}`, entry: entry(1, { text }) });
const plain: ChatRow[] = [
  user('Fix the build'),
  assistant('I will look at it.\n\nThe build is green now.'),
  { kind: 'marker', key: 'marker 2', marker: 'compacted' },
  { kind: 'pending', key: 'pending 1', text: 'and the tests?', line: 'Sending…' },
];
const slot = { cards: false, starting: false };

describe('the Chat View engine', () => {
  it('is native when the switch is on and the native list draws every row', () => {
    expect(chatEngine(true, plain, slot)).toBe('native');
  });

  it('is React Native while the switch is off', () => {
    expect(chatEngine(false, plain, slot)).toBe('react-native');
  });

  it('is native for tool, thread, command, output and notice rows, and Show all, in plain text', () => {
    const call = entry(3, { role: 'tool_call', tool: 'Bash', text: '{"command":"make build"}' });
    const rows: ChatRow[] = [
      ...plain,
      { kind: 'tool', key: 'tool 3', call, result: entry(4, { role: 'tool_result', text: 'ok' }) },
      { kind: 'toolGroup', key: 'group 3', members: [{ kind: 'tool', key: 'tool 3', call, result: null }] },
      { kind: 'command', key: 'command 5', entry: entry(5, { role: 'command', text: 'git status' }) },
      { kind: 'commandOutput', key: 'output 6', entry: entry(6, { role: 'command_output', text: 'a\nb\nc\nd' }) },
      user('A long text', { clipped: 4096 }),
    ];
    expect(chatEngine(true, rows, slot)).toBe('native');
  });

  it('is React Native for a row with Markdown or a link, until stage 3', () => {
    expect(chatEngine(true, [...plain, assistant('A **bold** answer')], slot)).toBe('react-native');
    expect(chatEngine(true, [...plain, assistant('- one\n- two')], slot)).toBe('react-native');
    expect(chatEngine(true, [...plain, user('See https://example.com')], slot)).toBe('react-native');
    const result = entry(4, { role: 'tool_result', text: 'line 1\nline 2\nline 3\nline 4 https://example.com' });
    expect(chatEngine(true, [...plain, { kind: 'tool', key: 'tool 3', call: null, result }], slot)).toBe('react-native');
    const fetch = entry(5, { role: 'tool_call', tool: 'WebFetch', text: '{"url":"https://example.com"}' });
    const members = [{ kind: 'tool', key: 'tool 5', call: fetch, result: null }, { kind: 'tool', key: 'tool 6', call: fetch, result: null }] as const;
    expect(chatEngine(true, [...plain, { kind: 'toolGroup', key: 'group 5', members: [...members] }], slot)).toBe('react-native');
  });

  it('is React Native for what the Bottom Slot must show, until stage 4', () => {
    expect(chatEngine(true, plain, { cards: true, starting: false })).toBe('react-native');
    expect(chatEngine(true, plain, { cards: false, starting: true })).toBe('react-native');
    expect(chatEngine(true, [], slot)).toBe('react-native');
  });
});
