import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ChatListEvent, RowBatch } from './chat-list-contract';
import { batchJSON, encodeRows, forgetRows, NOTHING_SENT, type SentRows } from './chat-list-encoder';
import { chatRows, flattenGroups, groupToolRows, type ChatRow } from './chat-rows';
import type { ConversationState } from './conversation-store';
import type { EndedTurnSpan, Entry } from './conversation';
import type { PendingMessage } from './pending';

/**
 * The wire that the Swift decoder reads too (`modules/chat-list/tests/main.swift`).
 * After a deliberate change of the contract, write the fixtures again with
 * `CHAT_LIST_FIXTURES=write pnpm exec jest src/chat/chat-list-encoder.test.ts` and read the diff.
 */
const FIXTURES = join(__dirname, '../../modules/chat-list/tests/fixtures');

function matchesFixture(name: string, value: RowBatch | ChatListEvent[] | null) {
  const wire = JSON.parse(JSON.stringify(value)) as unknown;
  const file = join(FIXTURES, `${name}.json`);
  if (process.env.CHAT_LIST_FIXTURES === 'write') {
    mkdirSync(FIXTURES, { recursive: true });
    writeFileSync(file, `${JSON.stringify(wire, null, 2)}\n`);
  }
  expect(wire).toEqual(JSON.parse(readFileSync(file, 'utf8')));
}

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null, ...over,
});

const turnEnd = new Date(2026, 11, 3, 18, 27).getTime();
const endedTurn: EndedTurnSpan = { turn: 1, started: turnEnd - 33_000, ended: turnEnd, durationMs: 32_328, end: 'done' };

/** One Entry or more of each role, so that the rows have all 12 kinds. */
const entries: Entry[] = [
  entry(0, { role: 'user', text: 'Look at https://example.com and http://localhost:3000 please' }),
  entry(1, { text: '# Plan\n\n**Bold** and `code`, with [a link](https://x.dev).\n\n- one\n- two\n\n```ts\nlet a = 1;\n```' }),
  entry(2, { role: 'tool_call', tool: 'Bash', call: 'c1', text: '{"command":"ls"}' }),
  entry(3, { role: 'tool_result', call: 'c1', text: 'a\nb' }),
  entry(4, { role: 'tool_call', tool: 'Read', call: 'c2', text: '{"file_path":"/a.ts"}' }),
  entry(5, { role: 'tool_result', call: 'c2', text: 'export {}' }),
  entry(6, {
    role: 'tool_call', tool: 'Agent', call: 'c3', text: '{"subagent_type":"Explore","description":"Explore the repo"}',
    threads: [{ id: 't1', kind: 'claude', title: 'Explore the repo' }],
  }),
  entry(7, { role: 'tool_result', call: 'c3', text: 'done\n<usage>tool_uses: 38</usage>' }),
  entry(8, { role: 'command', text: '/compact' }),
  entry(9, { role: 'command_output', text: 'line 1\nline 2\nline 3\nline 4' }),
  entry(10, { role: 'notice', text: 'The task result', notice: { status: 'completed', summary: 'Task done', taskId: null, toolUses: 33, durationMs: 540_000 } }),
  entry(11, { role: 'recap', text: 'The plan is done. Next: read https://example.com' }),
  entry(12, { role: 'user', text: 'A long message', clipped: 20_000, turn: 2 }),
];

const conversation = (held: readonly Entry[]): Pick<ConversationState, 'entries' | 'markers' | 'turns' | 'agent'> => ({
  entries: held, markers: [{ before: 8, kind: 'compacted', at: null }], turns: { 1: endedTurn }, agent: 'claude',
});
const pending = (id: string, text: string): PendingMessage => ({ id, text, conversation: 'c', from: 13, sent: false, index: null });

/** The rows as the Chat View lists them: grouped, with each open group's members after it. */
function listed(held: readonly Entry[], waiting: readonly PendingMessage[], open: ReadonlySet<string>): ChatRow[] {
  return flattenGroups(groupToolRows(chatRows(conversation(held), waiting)), open);
}

function send(rows: readonly ChatRow[], open: ReadonlySet<string>, sent: SentRows) {
  return encodeRows(rows, open, sent);
}

const GROUP = 'group 2';
const firstOpen = new Set([GROUP, 'entry 2']);
const first = send(listed(entries, [pending('p1', 'Next step')], firstOpen), firstOpen, NOTHING_SENT);

describe('the first batch to a native list', () => {
  it('has every row kind, each with its content', () => {
    expect(first.batch?.rows.map((row) => row.kind)).toEqual([
      'user', 'assistant', 'toolGroup', 'tool', 'tool', 'thread', 'marker', 'command', 'commandOutput', 'notice', 'turn', 'recap', 'user', 'pending',
    ]);
    expect(first.batch?.order.map((stamp) => stamp.key)).toEqual(first.batch?.rows.map((row) => row.key));
  });

  it('carries every word that a cell draws', () => {
    const rows = first.batch!.rows;
    expect(rows[0]).toMatchObject({ kind: 'user', text: [{ text: 'Look at ' }, { text: 'https://example.com', link: 'https://example.com' }, { text: ' and ' },
      { text: 'http://localhost:3000', link: 'http://localhost:3000', local: true }, { text: ' please' }] });
    expect(rows[2]).toMatchObject({ kind: 'toolGroup', title: 'Used 2 tools', detail: 'Bash · Read', open: true });
    expect(rows[3]).toMatchObject({ kind: 'tool', name: 'Bash', summary: 'ls', size: '3 B', open: true, nested: true, result: { text: [{ text: 'a\nb' }] } });
    expect(rows[4]).not.toHaveProperty('result');
    expect(rows[5]).toMatchObject({ kind: 'thread', name: 'Agent · Explore', title: 'Explore the repo', trail: '38 tool calls', live: null });
    expect(rows[8]).toMatchObject({ kind: 'commandOutput', text: [{ text: 'line 1\nline 2\nline 3' }], open: false });
    expect(rows[9]).toMatchObject({ kind: 'notice', mark: 'completed', summary: 'Task done', usage: '33 tools · 9 min', open: false });
    expect(rows[11]).toMatchObject({ kind: 'recap', text: [{ text: '※ Recap  ', marks: ['bold'] }, { text: 'The plan is done. Next: read ' }, { text: 'https://example.com', link: 'https://example.com' }] });
    expect(rows[12]).toMatchObject({ kind: 'user', showAll: { entry: 12, label: 'Show all · 20 KB' } });
  });

  it('is the wire of the fixture that Swift decodes', () => {
    matchesFixture('batch-1', first.batch);
  });
});

describe('a later batch', () => {
  // The Pending Message came as user Entry 13, the Agent answered, and the user opened the notice.
  const held = [...entries, entry(13, { role: 'user', text: 'Next step', turn: 3 }), entry(14, { text: 'Done.', turn: 3 })];
  const open = new Set([...firstOpen, 'entry 10']);
  const second = send(listed(held, [], open), open, first.sent);

  it('carries only the rows that are new or draw differently', () => {
    expect(second.batch?.rows.map((row) => `${row.key} ${row.kind}`)).toEqual(['entry 10 notice', 'entry 13 user', 'entry 14 assistant']);
    expect(second.batch?.rows[0]).toMatchObject({ open: true, body: { text: [{ text: 'The task result' }] } });
  });

  it('keeps the rev of each row that did not change, and drops the rows that went', () => {
    const revs = new Map(first.batch!.order.map(({ key, rev }) => [key, rev]));
    const kept = second.batch!.order.filter(({ key }) => key !== 'entry 10' && revs.has(key));
    expect(kept.every(({ key, rev }) => revs.get(key) === rev)).toBe(true);
    expect(second.batch!.order.map(({ key }) => key)).not.toContain('pending p1');
    expect(second.batch!.order.slice(-2).map(({ key }) => key)).toEqual(['entry 13', 'entry 14']);
  });

  it('is the wire of the fixture that Swift decodes', () => {
    matchesFixture('batch-2', second.batch);
  });

  it('is null when nothing changed', () => {
    expect(send(listed(held, [], open), open, second.sent).batch).toBeNull();
  });

  it('sends the order alone when a row only goes', () => {
    const withPending = send(listed(held, [pending('p2', 'Later')], open), open, second.sent);
    const gone = send(listed(held, [], open), open, withPending.sent).batch;
    expect(gone?.rows).toEqual([]);
    expect(gone?.order).toEqual(second.batch?.order);
  });

  it('sends a row again when a group closes above it: the members go, the header changes', () => {
    const closed = new Set(['entry 10']);
    const batch = send(listed(held, [], closed), closed, second.sent).batch;
    expect(batch?.rows.map((row) => `${row.key} ${row.kind}`)).toEqual([`${GROUP} toolGroup`]);
    expect(batch?.order.map(({ key }) => key)).not.toContain('entry 2');
  });

  it('sends half an emoji as a replacement character, because native refuses a whole batch for one', () => {
    const { batch } = send(listed([entry(0, { role: 'user', text: 'half \ud83d, other half \udfe2, whole 🟢' })], [], new Set()), new Set(), NOTHING_SENT);
    expect(JSON.parse(batchJSON(batch!)).rows[0].text).toEqual([{ text: 'half \ufffd, other half \ufffd, whole 🟢' }]);
  });

  it('after a resync carries every row again, with revs above the old ones', () => {
    const again = send(listed(held, [], open), open, forgetRows(second.sent)).batch!;
    expect(again.rows.map((row) => row.key)).toEqual(again.order.map(({ key }) => key));
    expect(Math.min(...again.order.map(({ rev }) => rev))).toBeGreaterThan(Math.max(...second.batch!.order.map(({ rev }) => rev)));
  });
});

/** Each event type once. The Record makes the compiler fail when the union gains a type this list lacks. */
const EVENT_TYPES: Record<ChatListEvent['type'], true> = {
  toggle: true, openThread: true, link: true, linkAction: true, entryAction: true, showAll: true, topReached: true, atBottom: true, place: true, resync: true, refused: true, scroll: true,
  dragBegin: true, dragEnd: true, momentumBegin: true, momentumEnd: true, content: true, viewport: true, rowHeight: true, visible: true,
  anchorHeld: true, swipe: true,
};

const events: ChatListEvent[] = [
  { type: 'toggle', key: 'group 2' },
  { type: 'openThread', key: 'entry 6' },
  { type: 'link', url: 'https://example.com' },
  { type: 'linkAction', url: 'https://example.com', action: 'copy' },
  { type: 'entryAction', key: 'entry 4', action: 'select' },
  { type: 'showAll', entry: 11 },
  { type: 'topReached' },
  { type: 'atBottom', atBottom: false },
  { type: 'place', place: { anchor: 'entry 4', points: 12.5 } },
  { type: 'resync' },
  { type: 'refused', reason: 'version 2' },
  { type: 'scroll', offset: 1200.5, content: 4000, viewport: 700 },
  { type: 'dragBegin', offset: 1200 },
  { type: 'dragEnd', offset: 1100, velocity: -1.25 },
  { type: 'momentumBegin', offset: 1100 },
  { type: 'momentumEnd', offset: 900 },
  { type: 'content', height: 4100 },
  { type: 'viewport', height: 520 },
  { type: 'rowHeight', key: 'entry 3', height: 64 },
  { type: 'visible', keys: ['entry 2', 'entry 4'] },
  { type: 'anchorHeld', anchor: 'entry 4', by: -600 },
  { type: 'swipe', phase: 'moved', dx: -42, velocity: -0.8 },
];

describe('the events that native sends', () => {
  it('has one example of each type', () => {
    expect(events.map((event) => event.type).sort()).toEqual(Object.keys(EVENT_TYPES).sort());
  });

  it('is the wire of the fixture that Swift encodes', () => {
    matchesFixture('events', events);
  });
});
