import type { BackgroundTask, EndedTurnSpan, Entry, MarkerKind, Subagent } from './conversation';
import {
  chatRows, flattenGroups, formatBytes, formatSince, groupToolRows, noticeUsage, statusBeganAt, statusLine, textBytes, textPieces, threadLine,
  activeCounts, sheetRows, subagentActivityLine, threadTrail, toolGroupLine, toolSummary, toolUsesText, turnLine, type ChatRow,
  type ThreadRow,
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
    expect(toolSummary(`${'x'.repeat(8)}🟢${'x'.repeat(300)}`, 10)).toBe('xxxxxxxx…');
    expect(toolSummary(`${'x'.repeat(7)}🟢${'x'.repeat(300)}`, 10)).toBe('xxxxxxx🟢…');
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
    expect(statusLine({ agent: 'codex', status: 'working', autoReview: true, since: NOW - 120_000, now: NOW })).toBe('Codex · working · Auto-review');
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

  it('keeps the time when the Agent finished after a recap comes', () => {
    const entries = [entry(0, { at: '2026-11-28T09:45:00Z' }), entry(1, { role: 'recap', at: '2026-11-28T09:55:00Z' })];
    expect(statusBeganAt({ status: 'done', entries, markers: [], turns: {} }, NOW)).toBe(Date.parse('2026-11-28T09:45:00Z'));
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

  it('draws a recap under the line of the turn it tells about', () => {
    const rows = chatRows({
      entries: [entry(0, { role: 'user', turn: 1 }), entry(1, { turn: 1 }), entry(2, { role: 'recap', text: 'The parser is fixed.', turn: 1 })],
      markers: [],
      turns: { 1: endedTurn },
    });
    expect(shape(rows)).toEqual(['user', 'assistant', 'turn', 'recap']);
    expect(rows[3]).toMatchObject({ entry: { text: 'The parser is fixed.' } });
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

describe('the sub-agents that work, as the Host lists them', () => {
  const thread = (id: string) => ({ id, kind: 'claude', title: `task ${id}` });
  const call = (index: number, id: string) => entry(index, {
    role: 'tool_call', tool: 'Agent', call: `call-${id}`, text: '{"subagent_type":"Explore"}', threads: [thread(id)],
  });
  const launched = (index: number, id: string) => entry(index, { role: 'tool_result', call: `call-${id}`, text: 'Async agent launched successfully.\nagentId: ' + id });
  const notice = (index: number, taskId: string | null) => entry(index, {
    role: 'notice', text: 'done', notice: { status: 'completed', summary: 'Agent done', taskId, toolUses: 33, durationMs: 555_586 },
  });
  const sub = (id: string, over: Partial<Subagent> = {}): Subagent => ({
    thread: id, parent: null, title: `task ${id}`, name: 'Explore', running: true, tools: 0, now: null, ...over,
  });
  const threadRow = (entries: Entry[], subagents: Subagent[] | null) =>
    chatRows({ entries, markers: [], subagents }).find((row) => row.kind === 'thread') as ThreadRow;
  const task = (id: string, over: Partial<BackgroundTask> = {}): BackgroundTask => ({ id, owner: null, kind: 'shell', title: `run ${id}`, ...over });
  const sheet = (list: Subagent[] | null, tasks: BackgroundTask[] | null = null) =>
    sheetRows(list, tasks).map((row) => (row.kind === 'subagent' ? `${row.depth} ${row.subagent.thread}` : `${row.depth} ${row.words}`));
  const listed = (list: Subagent[] | null) => sheet(list);

  it('counts the running sub-agents at every depth, and none with no list', () => {
    expect(activeCounts([sub('a'), sub('b', { parent: 'a' }), sub('c', { running: false }), sub('d', { parent: 'b' })], null)).toEqual({ subagents: 3, shells: 0, monitors: 0 });
    expect(activeCounts(null, null)).toEqual({ subagents: 0, shells: 0, monitors: 0 });
    expect(activeCounts([], [])).toEqual({ subagents: 0, shells: 0, monitors: 0 });
  });

  it('counts the shells and the Monitors apart from the sub-agents, at every owner', () => {
    expect(activeCounts([sub('a')], [task('s1'), task('s2', { owner: 'a' }), task('m1', { kind: 'monitor' }), task('s3', { owner: 'gone' })]))
      .toEqual({ subagents: 1, shells: 3, monitors: 1 });
    expect(activeCounts(null, [task('m1', { kind: 'monitor' })])).toEqual({ subagents: 0, shells: 0, monitors: 1 });
  });

  it('lists the Pane’s own tasks first, then each sub-agent with its tasks one level deeper and its sub-agents after them', () => {
    expect(sheet(
      [sub('a'), sub('a1', { parent: 'a' }), sub('b')],
      [task('s1', { owner: 'a' }), task('m1', { kind: 'monitor', owner: 'a1' }), task('s0'), task('s9', { owner: 'gone' })],
    )).toEqual(['0 shell · run s0', '0 shell · run s9', '0 a', '1 shell · run s1', '1 a1', '2 monitor · run m1', '0 b']);
  });

  it('lists a sub-agent that does not run when a task or a sub-agent under it runs', () => {
    expect(sheet([sub('a', { running: false }), sub('b', { running: false })], [task('s1', { owner: 'a' })])).toEqual(['0 a', '1 shell · run s1']);
    expect(sheet([sub('a', { running: false }), sub('b', { running: false })], [])).toEqual([]);
  });

  it('lists each running one under its parent, depth first, and a parent that does not run only for a running one under it', () => {
    expect(listed([
      sub('a', { running: false }), sub('b'), sub('a1', { parent: 'a' }), sub('a1x', { parent: 'a1' }),
      sub('c', { running: false }), sub('c1', { parent: 'c', running: false }), sub('b1', { parent: 'b', running: false }),
    ])).toEqual(['0 a', '1 a1', '2 a1x', '0 b']);
    // A parent that the list does not have puts its sub-agent at the top.
    expect(listed([sub('x', { parent: 'gone' })])).toEqual(['0 x']);
    expect(listed(null)).toEqual([]);
  });

  it("takes a thread row's running from the list, also after its notice, and not from the Entries", () => {
    expect(threadTrail(threadRow([call(0, 'a'), launched(1, 'a'), notice(2, 'a')], [sub('a')]))).toBe('working');
    expect(threadTrail(threadRow([call(0, 'a')], [sub('a', { running: false })]))).toBe('');
    // A thread that the list does not have, or no list at all, does not run.
    expect(threadTrail(threadRow([call(0, 'a')], [sub('b')]))).toBe('');
    expect(threadTrail(threadRow([call(0, 'a'), launched(1, 'a')], null))).toBe('');
  });

  it('says what a running sub-agent does in the words of a Tool group', () => {
    const row = threadRow([call(0, 'a'), launched(1, 'a')], [sub('a', { tools: 12, now: { tool: 'Bash', summary: 'make test' } })]);
    expect(subagentActivityLine(row.subagent)).toEqual({ title: 'Used 12 tools, now using Bash', detail: 'make test' });
    expect(threadTrail(row)).toBe('');
    expect(subagentActivityLine(sub('a', { tools: 1 }))).toEqual({ title: 'Used 1 tool', detail: '' });
    expect(subagentActivityLine(sub('a'))).toBeNull();
    expect(subagentActivityLine(sub('a', { running: false, tools: 5 }))).toBeNull();
  });

  it('ends the row of a sub-agent that stopped with the usage of its notice', () => {
    expect(threadTrail(threadRow([call(0, 'a'), launched(1, 'a'), notice(2, 'a')], [sub('a', { running: false, tools: 33 })]))).toBe('33 tools · 9 min');
  });

  it('adds the count to the Status line', () => {
    const time = { since: 0, now: 10 * 60_000 };
    const active = (subagents: number, shells = 0, monitors = 0) => ({ subagents, shells, monitors });
    expect(statusLine({ agent: 'claude', status: 'working', ...time, active: active(1) })).toBe('Claude Code · working · 10 min ago · 1 sub-agent active');
    expect(statusLine({ agent: 'codex', status: 'done', ...time, active: active(3) })).toBe('Codex · done · 10 min ago · 3 sub-agents active');
    expect(statusLine({ agent: 'claude', status: 'working', ...time, active: active(1, 2, 1) })).toBe('Claude Code · working · 10 min ago · 1 sub-agent · 2 shells · 1 monitor active');
    expect(statusLine({ agent: 'claude', status: 'done', ...time, active: active(0, 1, 2) })).toBe('Claude Code · done · 10 min ago · 1 shell · 2 monitors active');
    expect(statusLine({ agent: 'claude', status: 'done', ...time, active: active(0) })).toBe('Claude Code · done · 10 min ago');
  });
});

describe('a call that started several sub-agents', () => {
  const one = { id: 'store-reader', kind: 'membr', title: 'store-reader' };
  const two = { id: 'log-reader', kind: 'membr', title: 'log-reader' };
  const call = entry(10, { role: 'tool_call', tool: 'spawn', call: 'toolu_1', text: '{}', threads: [one, two] });
  const result = entry(11, { role: 'tool_result', call: 'toolu_1', text: 'started 2' });

  it('draws a thread row for each, in order, which share its result and open each its own Thread', () => {
    const log = { thread: 'log-reader', parent: null, title: 'log-reader', name: 'membr', running: true, tools: 2, now: null };
    const rows = chatRows({ entries: [call, result], markers: [], subagents: [log] });
    expect(rows.map((row) => (row.kind === 'thread' ? [row.key, row.thread.id, row.result?.index, row.subagent?.tools ?? null] : row.kind)))
      .toEqual([['entry 10', 'store-reader', 11, null], ['entry 10 thread 1', 'log-reader', 11, 2]]);
  });

  it("names each row by its Thread's title, as a Membr call names no sub-agent type", () => {
    const [first, second] = chatRows({ entries: [call], markers: [] }).filter((row) => row.kind === 'thread');
    expect([first, second].map((row) => row!.kind === 'thread' && threadLine(row!).name)).toEqual(['spawn · store-reader', 'spawn · log-reader']);
  });
});
