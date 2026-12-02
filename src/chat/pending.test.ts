import type { Entry } from './conversation';
import { pendingLine, stillPending, type PendingMessage } from './pending';

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null, ...over,
});
const user = (index: number, over: Partial<Entry> = {}) => entry(index, { role: 'user', ...over });
const message = (id: string, from: number, over: Partial<PendingMessage> = {}): PendingMessage => ({
  id, text: `text ${id}`, conversation: 'c1', from, sent: true, index: null, ...over,
});
const ids = (pending: readonly PendingMessage[]) => pending.map((held) => held.id);
const conversation = (entries: Entry[], over: { id?: string | null; agent?: string | null } = {}) => ({ id: 'c1', agent: 'claude', entries, ...over });

describe('which Pending Messages still wait', () => {
  it('keeps a message until a user Entry opens a turn at or after its start', () => {
    const pending = [message('a', 2)];
    expect(stillPending(pending, conversation([user(0), entry(1)]))).toBe(pending);
    expect(ids(stillPending(pending, conversation([user(0), entry(1), entry(2)])))).toEqual(['a']);
    expect(ids(stillPending(pending, conversation([user(0), entry(1), entry(2), user(3, { text: 'other words', turn: 2 })])))).toEqual([]);
  });

  it('takes no user Entry that opens no turn, such as a task notification', () => {
    const pending = [message('a', 2)];
    const turn1 = [user(0), entry(1)];
    expect(ids(stillPending(pending, conversation([...turn1, user(2, { text: '<task-notification>' })])))).toEqual(['a']);
    expect(ids(stillPending(pending, conversation([...turn1, user(2, { text: '<task-notification>' }), user(3, { turn: 2 })])))).toEqual([]);
  });

  it('lets a command open a turn, and takes no command output or notice', () => {
    const pending = [message('a', 2)];
    const turn1 = [user(0), entry(1)];
    const output = entry(3, { role: 'command_output', turn: 2 });
    const notice = entry(4, { role: 'notice', turn: 2 });
    expect(ids(stillPending(pending, conversation([...turn1, output, notice])))).toEqual(['a']);
    expect(ids(stillPending(pending, conversation([...turn1, entry(2, { role: 'command', turn: 2 }), output, notice])))).toEqual([]);
  });

  it('takes no Marker Entry for the message', () => {
    const pending = [message('a', 2)];
    expect(ids(stillPending(pending, conversation([user(2, { meta: 'interrupt' }), user(3, { meta: 'compact_summary' })])))).toEqual(['a']);
  });

  it('replaces the oldest message first, one Entry for each message', () => {
    const pending = [message('a', 2), message('b', 2), message('c', 4, { sent: false })];
    expect(ids(stillPending(pending, conversation([user(3)])))).toEqual(['b', 'c']);
    expect(ids(stillPending(pending, conversation([user(3), entry(4), user(5, { turn: 2 })])))).toEqual(['c']);
    expect(ids(stillPending(pending, conversation([user(3), user(5, { turn: 2 }), user(6, { turn: 3 })])))).toEqual([]);
  });

  it('drops the messages of another conversation, and all of them when no Agent runs', () => {
    const pending = [message('a', 2), message('b', 0, { conversation: 'c2' })];
    expect(ids(stillPending(pending, conversation([], { id: 'c2' })))).toEqual(['b']);
    expect(stillPending(pending, conversation([], { agent: null, id: null }))).toEqual([]);
  });

  it('gives a message sent before the Agent had a conversation to the first conversation that comes', () => {
    const pending = [message('a', 0, { conversation: null })];
    expect(stillPending(pending, conversation([], { id: null }))).toBe(pending);
    const kept = stillPending(pending, conversation([], { id: 'c9' }));
    expect(kept).toEqual([expect.objectContaining({ id: 'a', conversation: 'c9' })]);
    expect(stillPending(kept, conversation([user(0)], { id: 'c9' }))).toEqual([]);
  });
});

describe('the line under a Pending Message', () => {
  it('says Sending until the Lane delivers it, then names the Agent it waits for', () => {
    expect(pendingLine(message('a', 0, { sent: false }), 'claude')).toBe('Sending…');
    expect(pendingLine(message('a', 0), 'claude')).toBe('Sent · waiting for Claude Code');
    expect(pendingLine(message('a', 0), 'codex')).toBe('Sent · waiting for Codex');
    // An Agent that brings its own Chat Adapter goes by the name its Pane gave, as on the Mac.
    expect(pendingLine(message('a', 0), 'membr')).toBe('Sent · waiting for membr');
    expect(pendingLine(message('a', 0), null)).toBe('Sent · waiting for the Agent');
  });
});

describe('the Pending Message of a Say', () => {
  it('waits for the Entry with its index, and an Entry of another index does not take it, whatever its turn', () => {
    const pending = [message('a', 5, { index: 7 })];
    expect(stillPending(pending, conversation([user(5, { turn: 5 }), entry(6, { turn: 5 })]))).toBe(pending);
    expect(stillPending(pending, conversation([user(5, { turn: 5 }), entry(6, { turn: 5 }), user(7, { turn: 5, text: 'changed' })]))).toEqual([]);
  });

  it('keeps the Entry it names from a message of the turn rule, which waits for the next turn', () => {
    const pending = [message('turn', 5), message('say', 5, { index: 5 })];
    expect(ids(stillPending(pending, conversation([user(5, { turn: 5 })])))).toEqual(['turn']);
    expect(ids(stillPending(pending, conversation([user(5, { turn: 5 }), user(6, { turn: 6 })])))).toEqual([]);
  });

  it('goes with its conversation, as a message of the turn rule does', () => {
    expect(stillPending([message('a', 0, { index: 3 })], conversation([], { id: 'c2' }))).toEqual([]);
  });
});
