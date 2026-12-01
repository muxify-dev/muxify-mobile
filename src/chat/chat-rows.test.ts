import type { Entry, MarkerKind } from './conversation';
import { chatRows, formatBytes, formatSince, statusBeganAt, statusLine, textBytes, textPieces, threadLine, toolSummary, toolUsesText } from './chat-rows';

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, thread: null, clipped: null, meta: null, turn: 1, ...over,
});
const marker = (before: number, kind: MarkerKind) => ({ before, kind });
const shape = (rows: ReturnType<typeof chatRows>) => rows.map((row) => (row.kind === 'marker' ? `marker:${row.marker}` : row.kind));

describe('the rows of a conversation', () => {
  it('draws the Pending Messages last, after a Marker that ends the Transcript', () => {
    const pending = [
      { id: 'a', text: 'first', conversation: 'c1', from: 2, sent: true },
      { id: 'b', text: 'second', conversation: 'c1', from: 2, sent: false },
    ];
    const rows = chatRows({ entries: [entry(0, { role: 'user' }), entry(1)], markers: [marker(2, 'aborted')], agent: 'claude' }, pending);
    expect(shape(rows)).toEqual(['user', 'assistant', 'marker:aborted', 'pending', 'pending']);
    expect(rows.slice(3)).toEqual([
      { kind: 'pending', key: 'pending a', text: 'first', line: 'Sent · waiting for Claude Code' },
      { kind: 'pending', key: 'pending b', text: 'second', line: 'Sending…' },
    ]);
  });

  it('draws a tool call and its result, linked by call, as one row at the call', () => {
    const rows = chatRows({
      entries: [
        entry(0, { role: 'user' }),
        entry(1, { role: 'tool_call', tool: 'Bash', call: 'c1', text: '{"command":"ls"}' }),
        entry(2, { role: 'assistant' }),
        entry(3, { role: 'tool_result', call: 'c1', text: 'a b' }),
      ],
      markers: [],
    });
    expect(shape(rows)).toEqual(['user', 'tool', 'assistant']);
    expect(rows[1]).toMatchObject({ kind: 'tool', call: { index: 1 }, result: { index: 3 } });
  });

  it('draws a call with no result yet, and a result whose call the phone does not hold', () => {
    const rows = chatRows({
      entries: [entry(5, { role: 'tool_result', call: 'old' }), entry(6, { role: 'tool_call', call: 'c2' })],
      markers: [],
    });
    expect(rows).toMatchObject([
      { kind: 'tool', call: null, result: { index: 5 } },
      { kind: 'tool', call: { index: 6 }, result: null },
    ]);
  });

  it('puts a Marker before the Entry it names, and one after the last Entry at the end', () => {
    const rows = chatRows({ entries: [entry(0), entry(1)], markers: [marker(1, 'resumed'), marker(2, 'api_error')] });
    expect(shape(rows)).toEqual(['assistant', 'marker:resumed', 'assistant', 'marker:api_error']);
  });

  it('draws a user Entry with a meta as its Marker line, and no bubble', () => {
    const rows = chatRows({
      entries: [entry(0, { role: 'user', meta: 'compact_summary', text: 'SECRET summary' }), entry(1, { role: 'user', meta: 'interrupt' })],
      markers: [],
    });
    expect(shape(rows)).toEqual(['marker:compacted', 'marker:aborted']);
  });

  it('does not draw the Marker line twice when the Host sent a Marker of the same kind before the meta Entry', () => {
    const rows = chatRows({
      entries: [entry(0, { role: 'user', meta: 'compact_summary' })],
      markers: [marker(0, 'compacted')],
    });
    expect(shape(rows)).toEqual(['marker:compacted']);
  });

  it('draws a call that started a sub-agent as a thread row', () => {
    const thread = { id: 't1', kind: 'claude', title: 'Find callers' };
    expect(shape(chatRows({ entries: [entry(0, { role: 'tool_call', call: 'c', thread })], markers: [] }))).toEqual(['thread']);
  });

  it('keeps a row key when the conversation grows', () => {
    const first = chatRows({ entries: [entry(0), entry(1, { role: 'tool_call', call: 'c' })], markers: [] });
    const later = chatRows({ entries: [entry(0), entry(1, { role: 'tool_call', call: 'c' }), entry(2, { role: 'tool_result', call: 'c' })], markers: [] });
    expect(later.map((row) => row.key)).toEqual(first.map((row) => row.key));
  });
});

describe('what a tool row says', () => {
  it('summarises the input in one line from its most telling field', () => {
    expect(toolSummary('{"command":"go test ./parser/..."}')).toBe('go test ./parser/...');
    expect(toolSummary('{"description":"Find callers","prompt":"List\\nevery caller"}')).toBe('Find callers');
    expect(toolSummary('{"n":1,"label":"x"}')).toBe('x');
    expect(toolSummary('plain  text\nover lines')).toBe('plain text over lines');
    expect(toolSummary('x'.repeat(300), 10)).toBe('xxxxxxxxx…');
  });

  it('gives the size of a result as the Host counted it', () => {
    expect(textBytes(entry(0, { text: 'héllo' }))).toBe(6);
    expect(textBytes(entry(0, { text: 'cut', clipped: 8144 }))).toBe(8144);
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(8144)).toBe('8.0 KB');
    expect(formatBytes(200 * 1024)).toBe('200 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('the Status row', () => {
  const NOW = Date.parse('2026-11-28T10:00:00Z');
  it('says the Status and the time since it changed, or that no turn came yet', () => {
    expect(statusLine('working', NOW - 2 * 60_000, NOW)).toBe('working · 2 min');
    expect(statusLine('done', NOW - 30_000, NOW)).toBe('done · just now');
    expect(statusLine(null, NOW, NOW)).toBe('No turn yet');
    expect(formatSince(3 * 3_600_000)).toBe('3 h');
    expect(formatSince(50 * 3_600_000)).toBe('2 d');
  });

  it('dates a working Status from the last user turn, and another Status from the last Entry', () => {
    const entries = [
      entry(0, { role: 'user', at: '2026-11-28T09:50:00Z' }),
      entry(1, { role: 'assistant', at: '2026-11-28T09:55:00Z' }),
    ];
    expect(statusBeganAt({ status: 'working', entries }, NOW)).toBe(Date.parse('2026-11-28T09:50:00Z'));
    expect(statusBeganAt({ status: 'done', entries }, NOW)).toBe(Date.parse('2026-11-28T09:55:00Z'));
    expect(statusBeganAt({ status: 'done', entries: [] }, NOW)).toBe(NOW);
  });
});

describe("what a sub-agent's row says", () => {
  const thread = { id: 'a1', kind: 'claude', title: 'Find the flaky test' };
  const call = entry(4, { role: 'tool_call', tool: 'Agent', call: 't1', text: '{"subagent_type":"Explore","description":"Find the flaky test"}', thread });

  it('names the tool and the type, with the description dim, and counts the tool calls from the result', () => {
    const result = entry(9, { role: 'tool_result', call: 't1', text: 'Found it.\n<usage>subagent_tokens: 1200\ntool_uses: 38\nduration_ms: 9000</usage>' });
    expect(threadLine(call, result)).toEqual({ name: 'Agent · Explore', title: 'Find the flaky test', toolUses: 38 });
  });

  it('names the description in place of the type when the call names none, and counts nothing while it runs', () => {
    expect(threadLine({ ...call, text: '{"prompt":"look"}' }, null)).toEqual({ name: 'Agent · Find the flaky test', title: '', toolUses: null });
  });

  it('says one tool call, or many', () => {
    expect([toolUsesText(1), toolUsesText(38)]).toEqual(['1 tool call', '38 tool calls']);
  });
});

describe('the pieces of a long text', () => {
  it('gives pieces that join to the text, each at most the size, cut at a newline when one is near', () => {
    const text = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    const pieces = textPieces(text, 4096);
    expect(pieces.join('')).toBe(text);
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(4096);
    expect(pieces.slice(0, -1).every((piece) => piece.endsWith('\n'))).toBe(true);
  });

  it('never cuts between the two halves of a surrogate pair', () => {
    const text = '😀'.repeat(5000);
    const pieces = textPieces(text, 4095);
    expect(pieces.join('')).toBe(text);
    expect(pieces.every((piece) => !/[\uD800-\uDBFF]$/.test(piece))).toBe(true);
  });

  it('keeps a piece within the size when a newline sits right at it', () => {
    const text = `${'a'.repeat(4096)}\n${'b'.repeat(10)}`;
    expect(textPieces(text, 4096).map((piece) => piece.length)).toEqual([4096, 11]);
  });

  it('gives no pieces for no text', () => {
    expect(textPieces('')).toEqual([]);
  });
});
