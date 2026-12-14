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

  it('is React Native for a row that stage 1 does not draw', () => {
    expect(chatEngine(true, [...plain, assistant('A **bold** answer')], slot)).toBe('react-native');
    expect(chatEngine(true, [...plain, assistant('- one\n- two')], slot)).toBe('react-native');
    expect(chatEngine(true, [...plain, user('See https://example.com')], slot)).toBe('react-native');
    expect(chatEngine(true, [...plain, user('A long text', { clipped: 4096 })], slot)).toBe('react-native');
    expect(chatEngine(true, [...plain, { kind: 'tool', key: 'tool 3', call: entry(3, { role: 'tool_call', tool: 'Bash' }), result: null }], slot)).toBe('react-native');
  });

  it('is React Native for what the Bottom Slot must show, until stage 4', () => {
    expect(chatEngine(true, plain, { cards: true, starting: false })).toBe('react-native');
    expect(chatEngine(true, plain, { cards: false, starting: true })).toBe('react-native');
    expect(chatEngine(true, [], slot)).toBe('react-native');
  });
});
