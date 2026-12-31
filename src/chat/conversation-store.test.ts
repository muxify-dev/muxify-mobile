import type { Approval, ConversationItem, Entry, Head } from './conversation';
import { conversationCursor, emptyConversation, reduceConversation, withOlderEntries, type ConversationState } from './conversation-store';

const entry = (index: number, text = `entry ${index}`): Entry => ({
  index, at: null, role: 'assistant', tool: null, text, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null,
});
const head = (over: Partial<Head> = {}): ConversationItem => ({
  kind: 'head', head: { agent: 'claude', id: 'c1', starting: false, count: 0, status: 'working', now: null, approvals: [], verbs: [], adapterFailure: null, sendOff: null, autoReview: false, ...over },
});
const approval = (id: string): Approval => ({
  id, kind: 'tool', title: 't', body: '', call: null, thread: null, terminal: 'live', options: [], questions: [],
});
const play = (items: ConversationItem[], from: ConversationState = emptyConversation) => items.reduce(reduceConversation, from);
const indexes = (state: ConversationState) => state.entries.map((each) => each.index);

describe('the conversation store', () => {
  it('resumes: Entries up to 811 give after 811, and 812 to 841 land with no gap and no copy', () => {
    const held = play([head({ count: 812 }), ...Array.from({ length: 812 }, (_, i) => ({ kind: 'entry' as const, entry: entry(i) }))]);
    expect(conversationCursor(held)).toBe(811);

    const resumed = play(Array.from({ length: 30 }, (_, i) => ({ kind: 'entry' as const, entry: entry(812 + i) })), held);
    expect(indexes(resumed)).toEqual(Array.from({ length: 842 }, (_, i) => i));
    expect(resumed.count).toBe(842);
  });

  it('keeps the latest list of tasks, through a head of the same conversation, and drops it with a new conversation', () => {
    const task = (id: string) => ({ id, owner: null, kind: 'shell' as const, title: id });
    expect(play([head()]).tasks).toBeNull();
    const held = play([head(), { kind: 'tasks', list: [task('a'), task('b')] }, { kind: 'tasks', list: [task('a')] }]);
    expect(held.tasks).toEqual([task('a')]);
    expect(play([head({ status: 'done' })], held).tasks).toEqual([task('a')]);
    expect(play([head({ id: 'c2' })], held).tasks).toBeNull();
    expect(play([{ kind: 'tasks', list: [] }], held).tasks).toEqual([]);
  });

  it('keeps the latest list of sub-agents, through a head of the same conversation, and drops it with a new conversation', () => {
    const sub = (thread: string, running: boolean) => ({ thread, parent: null, title: thread, name: 'Explore', running, tools: 0, now: null });
    expect(play([head()]).subagents).toBeNull();
    const held = play([head(), { kind: 'subagents', list: [sub('a', true), sub('b', true)] }, { kind: 'subagents', list: [sub('a', false)] }]);
    expect(held.subagents).toEqual([sub('a', false)]);
    expect(play([head({ status: 'done' })], held).subagents).toEqual([sub('a', false)]);
    expect(play([head({ id: 'c2' })], held).subagents).toBeNull();
  });

  it('has no cursor before an Entry', () => {
    expect(conversationCursor(emptyConversation)).toBeNull();
    expect(conversationCursor(play([head({ count: 4 })]))).toBeNull();
  });

  it('drops Entries, Markers and Approvals at a head with a new id, before the next Entry lands', () => {
    const held = play([
      head({ approvals: ['a1'] }),
      { kind: 'entry', entry: entry(0) }, { kind: 'marker', marker: { before: 1, kind: 'aborted', at: null } },
      { kind: 'approval', approval: approval('a1') },
    ]);
    expect(held).toMatchObject({ entries: [{ index: 0 }], markers: [{ before: 1 }], approvals: [{ id: 'a1' }] });

    const reset = play([head({ id: 'c2', agent: 'codex', count: 0, status: null })], held);
    expect(reset).toMatchObject({ id: 'c2', agent: 'codex', status: null, entries: [], markers: [], approvals: [] });
    expect(conversationCursor(reset)).toBeNull();
    expect(indexes(play([{ kind: 'entry', entry: entry(0, 'new') }], reset))).toEqual([0]);
  });

  it('keeps what it holds at a head with the same id and the same count', () => {
    const held = play([head({ count: 2 }), { kind: 'entry', entry: entry(0) }, { kind: 'entry', entry: entry(1) }]);
    expect(indexes(play([head({ count: 2, status: 'done' })], held))).toEqual([0, 1]);
  });

  it('drops the Entries at count and above when the Transcript got shorter', () => {
    const held = play([head({ count: 4 }), ...[0, 1, 2, 3].map((i) => ({ kind: 'entry' as const, entry: entry(i) })),
      { kind: 'marker' as const, marker: { before: 3, kind: 'compacted' as const, at: null } }]);
    const shorter = play([head({ count: 2 })], held);
    expect(indexes(shorter)).toEqual([0, 1]);
    expect(shorter.markers).toEqual([]);
    expect(conversationCursor(shorter)).toBe(1);
  });

  it('replaces an Entry that comes again with the same index, and keeps the Entries sorted', () => {
    const state = play([{ kind: 'entry', entry: entry(812, 'first') }, { kind: 'entry', entry: entry(810) }, { kind: 'entry', entry: entry(812, 'later') }]);
    expect(state.entries.map((each) => [each.index, each.text])).toEqual([[810, 'entry 810'], [812, 'later']]);
  });

  it('keeps clipped as the full byte length', () => {
    expect(play([{ kind: 'entry', entry: { ...entry(3), clipped: 8144 } }]).entries[0]!.clipped).toBe(8144);
  });

  it('keeps one Marker of a kind before an index, however often it comes', () => {
    const marker = { kind: 'marker' as const, marker: { before: 5, kind: 'aborted' as const, at: null } };
    expect(play([marker, marker, { kind: 'marker', marker: { before: 5, kind: 'resumed', at: null } }]).markers).toHaveLength(2);
  });

  it('keeps the time when the Host sends it for a Marker held without one', () => {
    const marker = { before: 5, kind: 'aborted' as const, at: null };
    const timed = { ...marker, at: '2026-12-03T18:27:52.634Z' };
    expect(play([
      { kind: 'marker', marker }, { kind: 'marker', marker: timed }, { kind: 'marker', marker },
    ]).markers).toEqual([timed]);
  });

  it('keeps open Approvals by id, closes one, and drops those that a head does not list', () => {
    const open = play([
      { kind: 'approval', approval: approval('a1') }, { kind: 'approval', approval: approval('a2') },
      { kind: 'approval', approval: { ...approval('a1'), title: 'again' } },
    ]);
    expect(open.approvals.map((each) => [each.id, each.title])).toEqual([['a2', 't'], ['a1', 'again']]);
    expect(play([{ kind: 'approval_closed', id: 'a2', by: 'chat' }], open).approvals.map((each) => each.id)).toEqual(['a1']);
    expect(play([head({ approvals: ['a2'] })], { ...open, id: 'c1' }).approvals.map((each) => each.id)).toEqual(['a2']);
  });
});

describe('older Entries in the conversation store', () => {
  const held = play([head({ count: 800 }), ...Array.from({ length: 200 }, (_, i) => ({ kind: 'entry' as const, entry: entry(600 + i) }))]);

  it('puts the Entries before the first one held in front, in order, with no copy', () => {
    const page = Array.from({ length: 200 }, (_, i) => entry(599 - i));
    const next = withOlderEntries(held, 'c1', { entries: [...page, entry(600, 'a copy'), entry(450)], turns: [] });
    expect(indexes(next)).toEqual(Array.from({ length: 400 }, (_, i) => 400 + i));
    expect(next.entries.find((each) => each.index === 600)!.text).toBe('entry 600');
  });

  it('keeps the state for another conversation id, or for no Entries before the first', () => {
    expect(withOlderEntries(held, 'c2', { entries: [entry(10)], turns: [] })).toBe(held);
    expect(withOlderEntries(held, 'c1', { entries: [entry(700)], turns: [] })).toBe(held);
    expect(withOlderEntries(emptyConversation, 'c1', { entries: [entry(1)], turns: [] })).toBe(emptyConversation);
  });

  it('adds Turn Spans from an older page and keeps the end that came on the live feed', () => {
    const first = { turn: 1, started: 0, ended: 30_000, end: 'done' as const, durationMs: 30_000 };
    const second = { ...first, turn: 2, started: 60_000, ended: 90_000 };
    const state = play([{ kind: 'turn', turn: second }], held);
    const next = withOlderEntries(state, 'c1', { entries: [entry(598), { ...entry(599), turn: 2 }], turns: [first, { ...second, ended: null }] });
    expect(next.turns).toEqual({ 1: first, 2: second });
    expect(play([head({ id: 'c2' })], next).turns).toEqual({});
  });
});

describe('the head of an Agent with its own Chat Adapter', () => {
  it('holds the verbs and the Adapter failure of the last head, and a head with no failure clears it', () => {
    const failed = head({ agent: 'membr', id: 'm-1', verbs: ['say'], adapterFailure: { reason: 'boom', restarts: true } });
    const held = [failed].reduce(reduceConversation, emptyConversation);
    expect(held).toMatchObject({ verbs: ['say'], adapterFailure: { reason: 'boom', restarts: true } });
    expect(reduceConversation(held, head({ agent: 'membr', id: 'm-1', verbs: ['say'] }))).toMatchObject({ verbs: ['say'], adapterFailure: null });
  });

  it('keeps the chat while a head says that Send is off, and lets it go with the next head', () => {
    const open = reduceConversation(emptyConversation, head({ count: 3, sendOff: 'Claude Code shows its agent list' }));
    expect(open).toMatchObject({ id: 'c1', count: 3, sendOff: 'Claude Code shows its agent list', adapterFailure: null });
    expect(reduceConversation(open, head({ count: 3 })).sendOff).toBeNull();
  });

  it('holds that the reviewer of the Agent decides until the next head', () => {
    const open = reduceConversation(emptyConversation, head({ agent: 'codex', status: 'working', autoReview: true }));
    expect(open.autoReview).toBe(true);
    expect(reduceConversation(open, head({ agent: 'codex', status: 'working' })).autoReview).toBe(false);
  });
});
