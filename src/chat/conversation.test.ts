import { protocolFrames } from '@/test-support/protocol-frames';

import { parseConversationItem, parseEntries, parseEntry } from './conversation';

const frames = protocolFrames('7-conversation');

describe('the pinned conversation frames', () => {
  it('parses every item of every conversation subscription', () => {
    const subscriptions = new Set(
      frames.filter((frame) => frame.kind === 'request' && frame.request.subscribe?.conversation).map((frame) => frame.id),
    );
    const items = frames.filter((frame) => frame.kind === 'item' && subscriptions.has(frame.id));
    expect(items.length).toBeGreaterThan(8);
    const parsed = items.map((frame) => parseConversationItem(frame.item));
    expect(parsed).not.toContain(null);
    expect(parsed.map((item) => item!.kind)).toEqual(items.map((frame) => Object.keys(frame.item)[0]));
  });

  it('reads a head with explicit nulls, a clipped Entry, a sub-agent thread and a Marker', () => {
    const items = frames.filter((frame) => frame.kind === 'item').map((frame) => parseConversationItem(frame.item)!);
    expect(items.find((item) => item.kind === 'head' && item.head.id === 'a7c3e9d2b14f')).toMatchObject({
      head: { agent: 'claude', status: null, count: 3, approvals: [] },
    });
    expect(items.find((item) => item.kind === 'entry' && item.entry.index === 3)).toMatchObject({ entry: { clipped: 8144, role: 'tool_result' } });
    expect(items.find((item) => item.kind === 'entry' && item.entry.index === 4)).toMatchObject({
      entry: { thread: { id: 'a7c3e9d2b14f', kind: 'claude', title: 'Find callers of Parse' }, tool: 'Agent' },
    });
    expect(items.find((item) => item.kind === 'marker')).toEqual({ kind: 'marker', marker: { before: 5, kind: 'aborted' } });
  });

  it('reads the entries of a conversation_entries answer', () => {
    const end = frames.find((frame) => frame.kind === 'end' && frame.end.ok?.entries?.length === 2)!;
    expect(parseEntries(end.end.ok).map((entry) => entry.index)).toEqual([0, 1]);
  });
});

describe('parseConversationItem', () => {
  const entry = { index: 1, role: 'assistant', text: 'hi', turn: 1 };

  it('gives no row for an unknown role, marker kind, Approval kind or item, and never throws', () => {
    expect(parseConversationItem({ entry: { ...entry, role: 'thinking' } })).toBeNull();
    expect(parseConversationItem({ marker: { before: 2, kind: 'rewound' } })).toBeNull();
    expect(parseConversationItem({ approval: { id: 'a', kind: 'mood' } })).toBeNull();
    expect(parseConversationItem({ typing: {} })).toBeNull();
    expect(parseEntries({ entries: [{ ...entry, role: 'thinking' }, entry] })).toHaveLength(1);
  });

  it('keeps a status or meta this phone does not know as none', () => {
    expect(parseConversationItem({ head: { agent: 'claude', id: 'x', count: 0, status: 'asleep', approvals: [] } }))
      .toMatchObject({ head: { status: null } });
    expect(parseEntry({ ...entry, meta: 'rewound' })).toMatchObject({ meta: null });
    expect(parseEntry({ ...entry, meta: 'interrupt' })).toMatchObject({ meta: 'interrupt' });
  });

  it('throws with the path of the first wrong field of a known item', () => {
    expect(() => parseConversationItem({ entry: { ...entry, index: '1' } })).toThrow('entry.index: expected a number');
    expect(() => parseConversationItem({ entry: { ...entry, thread: { id: 'a', kind: 'claude' } } })).toThrow('entry.thread.title: expected a string');
    expect(() => parseConversationItem({ head: { agent: 'claude', id: 'x', count: 0, status: null } })).toThrow('head.approvals: expected an array');
    expect(() => parseConversationItem({ marker: { kind: 'aborted' } })).toThrow('marker.before: expected a number');
    expect(() => parseConversationItem('entry')).toThrow('item: expected an object');
  });

  it('parses an Approval and its closing as the contract words them', () => {
    const option = { id: 'allow', label: 'Allow once', style: 'primary', takes_text: false, confirm: false, to_terminal: false };
    expect(parseConversationItem({
      approval: {
        id: 'ap1', kind: 'question', title: 'Which?', body: '', call: null, thread: null, terminal: 'blocked', options: [],
        questions: [{ id: 'q1', text: 'Pick', options: [option, { ...option, id: 'x', style: 'loud' }], multi: true, other: false }],
      },
    })).toMatchObject({
      kind: 'approval',
      approval: { terminal: 'blocked', questions: [{ multi: true, options: [{ takesText: false, style: 'primary' }, { style: 'normal' }] }] },
    });
    expect(parseConversationItem({ approval_closed: { id: 'ap1', by: 'terminal' } })).toEqual({ kind: 'approval_closed', id: 'ap1', by: 'terminal' });
  });
});
