import type { EndedTurnSpan, Entry, MarkerKind } from './conversation';
import {
  adapterFailureText, chatRows, flattenGroups, selectableEntry, formatBytes, formatSince, groupToolRows, noticeUsage, statusBeganAt, statusLine, textBytes, textPieces, threadLine,
  runningThreads, threadActivityLine, threadTrail, toolGroupLine, toolSummary, toolUsesText, turnLine, type ChatRow,
} from './chat-rows';

const entry = (index: number, over: Partial<Entry> = {}): Entry => ({
  index, at: null, role: 'assistant', tool: null, text: `entry ${index}`, call: null, threads: [], clipped: null, meta: null, turn: 1, notice: null, ...over,
});
const marker = (before: number, kind: MarkerKind, at: string | null = null) => ({ before, kind, at });
const shape = (rows: ReturnType<typeof chatRows>) => rows.map((row) => (row.kind === 'marker' ? `marker:${row.marker}` : row.kind));

const turnEnd = new Date(2026, 11, 3, 18, 27).getTime();
const endedTurn: EndedTurnSpan = { turn: 1, started: turnEnd - 33_000, ended: turnEnd, durationMs: 32_328, end: 'done' };

describe('the rows of a conversation', () => {
  it('draws the Pending Messages last, after a Marker that ends the Transcript', () => {
    const pending = [
      { id: 'a', text: 'first', conversation: 'c1', from: 2, sent: true, index: null },
      { id: 'b', text: 'second', conversation: 'c1', from: 2, sent: false, index: null },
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

  it('draws one line after each ended turn, even when its last Entry was folded into a tool row', () => {
    const rows = chatRows({
      entries: [
        entry(0, { role: 'user' }),
        entry(1, { role: 'tool_call', call: 'c1' }),
        entry(2, { role: 'tool_result', call: 'c1' }),
        entry(3, { role: 'user', turn: 2 }),
      ],
      markers: [],
      turns: { 1: endedTurn, 2: { turn: 2, started: turnEnd, ended: null } },
    });
    expect(shape(rows)).toEqual(['user', 'tool', 'turn', 'user']);
    expect(rows[2]).toMatchObject({ span: endedTurn });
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
    expect(shape(chatRows({ entries: [entry(0, { role: 'tool_call', call: 'c', threads: [thread] })], markers: [] }))).toEqual(['thread']);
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
  it('names the Agent, says the Status and the time since it changed, and clamps future times', () => {
    expect(statusLine({ agent: 'claude', status: 'working', since: NOW - 120_000, now: NOW })).toBe('Claude Code · working · 2 min ago');
    expect(statusLine({ agent: 'membr', status: 'done', since: NOW + 30_000, now: NOW })).toBe('membr · done · just now');
    expect(statusLine({ agent: 'pi', status: null, since: NOW, now: NOW })).toBe('No turn yet');
    expect(formatSince(59_999)).toBe('just now');
    expect(formatSince(3 * 3_600_000)).toBe('3 h ago');
    expect(formatSince(50 * 3_600_000)).toBe('2 d ago');
  });

  it('dates a working Status from the last user turn, and another Status from the last Entry', () => {
    const entries = [
      entry(0, { role: 'user', at: '2026-11-28T09:50:00Z' }),
      entry(1, { role: 'user', meta: 'compact_summary', at: '2026-11-28T09:55:00Z' }),
    ];
    const conversation = { entries, markers: [], turns: {} };
    expect(statusBeganAt({ ...conversation, status: 'working' }, NOW)).toBe(Date.parse('2026-11-28T09:50:00Z'));
    expect(statusBeganAt({ ...conversation, status: 'done' }, NOW)).toBe(Date.parse('2026-11-28T09:55:00Z'));
    expect(statusBeganAt({ ...conversation, status: 'done', entries: [] }, NOW)).toBe(NOW);
  });

  it('dates working from the running Turn Span, also before the turn has an Entry', () => {
    const started = Date.parse('2026-11-28T09:58:00Z');
    expect(statusBeganAt({
      status: 'working', entries: [], markers: [], turns: { 2: { turn: 2, started, ended: null } },
    }, NOW)).toBe(started);
  });

  it.each(['done', 'blocked', 'failed'] as const)('dates %s from the newest Entry or Marker', (status) => {
    const entries = [entry(0, { at: '2026-11-28T09:55:00Z' })];
    const earlier = marker(0, 'resumed', '2026-11-28T09:50:00Z');
    const later = marker(1, 'aborted', '2026-11-28T09:57:00Z');
    expect(statusBeganAt({ status, entries, markers: [earlier], turns: {} }, NOW)).toBe(Date.parse('2026-11-28T09:55:00Z'));
    expect(statusBeganAt({ status, entries, markers: [later, earlier], turns: {} }, NOW)).toBe(Date.parse('2026-11-28T09:57:00Z'));
  });
});

it('formats each outcome with the Host duration or the difference between the two times', () => {
  expect(turnLine(endedTurn)).toBe('Worked 32 s · 18:27');
  expect(turnLine({ ...endedTurn, end: 'failed', durationMs: null, started: turnEnd - 90_000 })).toBe('Failed after 1 min · 18:27');
  expect(turnLine({ ...endedTurn, end: 'aborted', durationMs: 3_780_000 })).toBe('Stopped after 1 h 3 min · 18:27');
});

describe("what a sub-agent's row says", () => {
  const thread = { id: 'a1', kind: 'claude', title: 'Find the flaky test' };
  const call = entry(4, { role: 'tool_call', tool: 'Agent', call: 't1', text: '{"subagent_type":"Explore","description":"Find the flaky test"}', threads: [thread] });

  it('names the tool and the type, with the description dim, and counts the tool calls from the result', () => {
    const result = entry(9, { role: 'tool_result', call: 't1', text: 'Found it.\n<usage>subagent_tokens: 1200\ntool_uses: 38\nduration_ms: 9000</usage>' });
    expect(threadLine({ call, thread, result })).toEqual({ name: 'Agent · Explore', title: 'Find the flaky test', toolUses: 38 });
  });

  it('names the description in place of the type when the call names none, and counts nothing while it runs', () => {
    expect(threadLine({ call: { ...call, text: '{"prompt":"look"}' }, thread, result: null })).toEqual({ name: 'Agent · Find the flaky test', title: '', toolUses: null });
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

describe('the rows of harness Entries', () => {
  const notice = { status: 'completed', summary: 'Agent "Explore" completed', taskId: null, toolUses: 33, durationMs: 555_586 };

  it('draws a command, its output and a notice, and nothing for an empty output', () => {
    const rows = chatRows({
      entries: [
        entry(0, { role: 'command', text: '/compact' }),
        entry(1, { role: 'command_output', text: 'Compacted' }),
        entry(2, { role: 'command', text: '! make' }),
        entry(3, { role: 'command_output', text: '' }),
        entry(4, { role: 'notice', text: 'result', notice }),
      ],
      markers: [],
    });
    expect(shape(rows)).toEqual(['command', 'commandOutput', 'command', 'notice']);
    expect(rows[3]).toMatchObject({ kind: 'notice', notice });
  });

  it('draws a notice that came without its object as a plain line', () => {
    const rows = chatRows({ entries: [entry(0, { role: 'notice', text: 'r' })], markers: [] });
    expect(rows).toMatchObject([{ kind: 'notice', notice: { summary: 'Background task finished', status: null } }]);
  });

  it('says the usage of a notice as tools and minutes, whatever the Host knows', () => {
    expect(noticeUsage(notice)).toBe('33 tools · 9 min');
    expect(noticeUsage({ ...notice, toolUses: 1, durationMs: 4_000 })).toBe('1 tool · 1 min');
    expect(noticeUsage({ ...notice, toolUses: null, durationMs: null })).toBe('');
    expect(noticeUsage({ ...notice, toolUses: 2, durationMs: null })).toBe('2 tools');
  });
});

describe('the Tool group', () => {
  const tool = (index: number, name: string, done = true) => [
    entry(index * 2, { role: 'tool_call', tool: name, call: `c${index}`, text: JSON.stringify({ command: `${name} ${index}` }) }),
    ...(done ? [entry(index * 2 + 1, { role: 'tool_result', call: `c${index}`, text: 'ok' })] : []),
  ];
  const rowsOf = (entries: Entry[], open: string[] = []) => {
    const grouped = groupToolRows(chatRows({ entries, markers: [] }));
    return { grouped, shown: flattenGroups(grouped, new Set(open)) };
  };
  const names = (rows: ReturnType<typeof chatRows>) =>
    rows.map((row) => (row.kind === 'toolGroup' ? `${row.key}[${row.members.length}]` : row.kind === 'tool' ? `${row.key}${row.nested ? ' nested' : ''}` : row.kind));

  it('turns a run of two or more tool rows into one group, and leaves a lone tool row', () => {
    const { grouped } = rowsOf([
      entry(100, { role: 'user' }), ...tool(1, 'Read'), ...tool(2, 'Grep'), entry(101),
      ...tool(3, 'Edit'), entry(102), ...tool(4, 'Bash'), ...tool(5, 'Bash'), ...tool(6, 'Bash'),
    ]);
    expect(names(grouped)).toEqual(['user', 'group 2[2]', 'assistant', 'entry 6', 'assistant', 'group 8[3]']);
  });

  it('ends a run at a thread row or a Marker', () => {
    const thread = entry(50, { role: 'tool_call', tool: 'Agent', call: 'cx', threads: [{ id: 't', kind: 'claude', title: 'x' }] });
    const { grouped } = rowsOf([...tool(1, 'Read'), ...tool(2, 'Read'), thread, ...tool(3, 'Read'), ...tool(4, 'Read')]);
    expect(names(grouped)).toEqual(['group 2[2]', 'thread', 'group 6[2]']);
    const marked = groupToolRows(chatRows({ entries: [...tool(1, 'Read'), ...tool(2, 'Read')], markers: [marker(6, 'aborted')] }));
    expect(names(marked)).toEqual(['group 2[2]', 'marker']);
  });

  it('keeps the key of a group while its run grows, and when it turns from a lone row into a group', () => {
    const lone = rowsOf([...tool(1, 'Read')]).grouped;
    const two = rowsOf([...tool(1, 'Read'), ...tool(2, 'Read')]).grouped;
    const three = rowsOf([...tool(1, 'Read'), ...tool(2, 'Read'), ...tool(3, 'Read')]).grouped;
    expect([lone[0].key, two[0].key, three[0].key]).toEqual(['entry 2', 'group 2', 'group 2']);
  });

  it('shows the members, nested, only while the group is open', () => {
    const entries = [...tool(1, 'Read'), ...tool(2, 'Grep'), entry(100, { role: 'user' })];
    expect(names(rowsOf(entries).shown)).toEqual(['group 2[2]', 'user']);
    expect(names(rowsOf(entries, ['group 2']).shown)).toEqual(['group 2[2]', 'entry 2 nested', 'entry 4 nested', 'user']);
    expect(names(rowsOf(entries, ['entry 2']).shown)).toEqual(['group 2[2]', 'user']);
  });

  it('says what a finished group used, names in the order first seen', () => {
    const { grouped } = rowsOf([...tool(1, 'Read'), ...tool(2, 'Grep'), ...tool(3, 'Read'), ...tool(4, 'Edit'), ...tool(5, 'Read')]);
    expect(toolGroupLine((grouped[0] as Extract<ChatRow, { kind: 'toolGroup' }>).members))
      .toEqual({ title: 'Used 5 tools', detail: 'Read ×3 · Grep · Edit' });
  });

  it('says what a group with a running tool has used and what runs', () => {
    const { grouped } = rowsOf([...tool(1, 'Read'), ...tool(2, 'Grep'), ...tool(3, 'Bash', false)]);
    expect(toolGroupLine((grouped[0] as Extract<ChatRow, { kind: 'toolGroup' }>).members))
      .toEqual({ title: 'Used 2 tools, now using Bash', detail: 'Bash 3' });
    const one = rowsOf([...tool(1, 'Read'), ...tool(3, 'Bash', false)]).grouped[0] as Extract<ChatRow, { kind: 'toolGroup' }>;
    expect(toolGroupLine(one.members).title).toBe('Used 1 tool, now using Bash');
  });
});

describe('what a long press on a row selects', () => {
  it('is the row text, the result of a tool row or its call while it runs, and nothing for a group, Marker or Pending Message', () => {
    const rows = chatRows({
      entries: [
        entry(0, { role: 'user' }), entry(1, { role: 'tool_call', call: 'a' }), entry(2, { role: 'tool_result', call: 'a' }),
        entry(3, { role: 'tool_call', call: 'b' }), entry(4, { role: 'command', text: '/x' }),
      ],
      markers: [marker(1, 'resumed')],
    }, [{ id: 'p', text: 'hi', conversation: 'c', from: 5, sent: false, index: null }]);
    expect(rows.map((row) => selectableEntry(row)?.index ?? null)).toEqual([0, null, 2, 3, 4, null]);
    expect(selectableEntry(groupToolRows(rows)[2])).toBeNull();
  });
});

describe('the sub-agents that work', () => {
  const thread = (id: string) => ({ id, kind: 'claude', title: `task ${id}` });
  const call = (index: number, id: string) => entry(index, {
    role: 'tool_call', tool: 'Agent', call: `call-${id}`, text: '{"subagent_type":"Explore"}', threads: [thread(id)],
  });
  const result = (index: number, id: string, text: string) => entry(index, { role: 'tool_result', call: `call-${id}`, text });
  const launched = (index: number, id: string) => result(index, id, 'Async agent launched successfully.\nagentId: ' + id);
  const notice = (index: number, taskId: string | null) => entry(index, {
    role: 'notice', text: 'done', notice: { status: 'completed', summary: 'Agent done', taskId, toolUses: 33, durationMs: 555_586 },
  });
  const activity = (id: string, tools: number, now: { tool: string; summary: string } | null = null) => ({ [id]: { thread: id, tools, now } });
  const running = (entries: Entry[], active = {}) => runningThreads(chatRows({ entries, markers: [], activity: active })).map((row) => row.thread.id);

  it('counts a thread whose call has no result', () => {
    expect(running([call(0, 'a')])).toEqual(['a']);
  });

  it('stops counting a thread once its call has an ordinary result', () => {
    expect(running([call(0, 'a'), call(1, 'b'), result(2, 'a', 'Found 3 callers.')])).toEqual(['b']);
  });

  it('keeps a background launch running until its task notice names the thread', () => {
    const entries = [call(0, 'a'), launched(1, 'a'), call(2, 'b'), launched(3, 'b')];
    const active = { ...activity('a', 3), ...activity('b', 1) };
    expect(running(entries, active)).toEqual(['a', 'b']);
    expect(running([...entries, entry(4), notice(5, 'a')], active)).toEqual(['b']);
  });

  it('counts every thread of the conversation, whatever rows the list mounts', () => {
    const entries = Array.from({ length: 5 }, (_, i) => [call(i * 2, `t${i}`), launched(i * 2 + 1, `t${i}`)]).flat();
    const active = Object.assign({}, ...entries.flatMap((e) => e.threads.map((thread) => activity(thread.id, 1))));
    expect(running(entries, active)).toHaveLength(5);
  });

  it('keeps a background launch running with no activity reported, until a notice names it', () => {
    expect(running([call(0, 'a'), launched(1, 'a')])).toEqual(['a']);
    // A notice with no task_id names no thread.
    expect(running([call(0, 'a'), launched(1, 'a'), notice(2, null)])).toEqual(['a']);
    expect(running([call(0, 'a'), launched(1, 'a'), notice(2, 'a')])).toEqual([]);
  });

  it('says what a running thread does in the words of a Tool group', () => {
    const rows = chatRows({
      entries: [call(0, 'a'), launched(1, 'a')], markers: [], activity: activity('a', 12, { tool: 'Bash', summary: 'make test' }),
    });
    const [row] = runningThreads(rows);
    expect(threadActivityLine(row)).toEqual({ title: 'Used 12 tools, now using Bash', detail: 'make test' });
    expect(threadTrail(row)).toBe('');
    const idle = chatRows({ entries: [call(0, 'a'), launched(1, 'a')], markers: [], activity: activity('a', 1) });
    expect(threadActivityLine(runningThreads(idle)[0])).toEqual({ title: 'Used 1 tool', detail: '' });
  });

  it('ends a thread row with the usage of its notice, and "working" with no activity', () => {
    const done = chatRows({ entries: [call(0, 'a'), launched(1, 'a'), notice(2, 'a')], markers: [], activity: activity('a', 33) });
    expect(done[0]).toMatchObject({ kind: 'thread' });
    expect(threadTrail(done[0] as never)).toBe('33 tools · 9 min');
    const bare = chatRows({ entries: [call(0, 'a')], markers: [] });
    expect(threadTrail(bare[0] as never)).toBe('working');
    const quiet = chatRows({ entries: [call(0, 'a'), launched(1, 'a')], markers: [] });
    expect(threadTrail(quiet[0] as never)).toBe('working');
  });

  it('adds the count to the Status line', () => {
    const time = { since: 0, now: 10 * 60_000 };
    expect(statusLine({ agent: 'claude', status: 'working', ...time, subAgents: 1 })).toBe('Claude Code · working · 10 min ago · 1 sub-agent active');
    expect(statusLine({ agent: 'codex', status: 'done', ...time, subAgents: 3 })).toBe('Codex · done · 10 min ago · 3 sub-agents active');
  });
});

describe('a call that started several sub-agents', () => {
  const one = { id: 'store-reader', kind: 'membr', title: 'store-reader' };
  const two = { id: 'log-reader', kind: 'membr', title: 'log-reader' };
  const call = entry(10, { role: 'tool_call', tool: 'spawn', call: 'toolu_1', text: '{}', threads: [one, two] });
  const result = entry(11, { role: 'tool_result', call: 'toolu_1', text: 'started 2' });

  it('draws a thread row for each, in order, which share its result and open each its own Thread', () => {
    const rows = chatRows({ entries: [call, result], markers: [], activity: { 'log-reader': { thread: 'log-reader', tools: 2, now: null } } });
    expect(rows.map((row) => (row.kind === 'thread' ? [row.key, row.thread.id, row.result?.index, row.activity?.tools ?? null] : row.kind)))
      .toEqual([['entry 10', 'store-reader', 11, null], ['entry 10 thread 1', 'log-reader', 11, 2]]);
  });

  it("names each row by its Thread's title, as a Membr call names no sub-agent type", () => {
    const [first, second] = chatRows({ entries: [call], markers: [] }).filter((row) => row.kind === 'thread');
    expect([first, second].map((row) => row!.kind === 'thread' && threadLine(row!).name)).toEqual(['spawn · store-reader', 'spawn · log-reader']);
  });
});

describe('the failure of a Chat Adapter', () => {
  it('says the reason, and "Restarting…" under it while the Host waits to start the Adapter again', () => {
    expect(adapterFailureText({ reason: 'The Adapter exited with status 1: boom', restarts: true })).toBe('The Adapter exited with status 1: boom\nRestarting…');
    expect(adapterFailureText({ reason: 'The Adapter cannot start', restarts: false })).toBe('The Adapter cannot start');
  });
});
