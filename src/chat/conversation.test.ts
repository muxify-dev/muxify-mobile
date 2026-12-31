import { protocolFrames } from '@/test-support/protocol-frames';

import { parseConversationItem, parseConversationEntries, parseEntry } from './conversation';

const frames = protocolFrames('8-conversation');
const approvalFrames = protocolFrames('9-approvals');

describe('the pinned conversation frames', () => {
  it('parses every item of every conversation subscription', () => {
    const subscriptions = new Set(
      frames.filter((frame) => frame.kind === 'request' && frame.request.subscribe?.conversation).map((frame) => frame.id),
    );
    const items = frames.filter((frame) => frame.kind === 'item' && subscriptions.has(frame.id));
    expect(items.length).toBeGreaterThan(8);
    // The phone declares `subagents`, so the Host never sends it the `thread_activity` of older clients: it is unknown here.
    const known = items.filter((frame) => !('thread_activity' in frame.item));
    expect(items.map((frame) => parseConversationItem(frame.item)).filter((item) => item === null)).toHaveLength(items.length - known.length);
    const parsed = known.map((frame) => parseConversationItem(frame.item));
    expect(parsed).not.toContain(null);
    expect(parsed.map((item) => item!.kind)).toEqual(known.map((frame) => Object.keys(frame.item)[0]));
  });

  it('reads a head with explicit nulls, a clipped Entry, a sub-agent thread and a Marker', () => {
    const items = frames.filter((frame) => frame.kind === 'item').map((frame) => parseConversationItem(frame.item)!);
    expect(items.find((item) => item.kind === 'head' && item.head.id === 'a7c3e9d2b14f')).toMatchObject({
      head: { agent: 'claude', status: null, count: 3, approvals: [] },
    });
    expect(items.find((item) => item.kind === 'entry' && item.entry.index === 3)).toMatchObject({ entry: { clipped: 8144, role: 'tool_result' } });
    expect(items.find((item) => item.kind === 'entry' && item.entry.index === 4)).toMatchObject({
      entry: { threads: [{ id: 'a7c3e9d2b14f', kind: 'claude', title: 'Find callers of Parse' }], tool: 'Agent' },
    });
    expect(items.find((item) => item.kind === 'marker')).toEqual({ kind: 'marker', marker: { before: 5, kind: 'aborted', at: null } });
  });

  it('reads a command, its output and a notice with its usage', () => {
    const items = frames.filter((frame) => frame.kind === 'item').map((frame) => parseConversationItem(frame.item)!);
    const entryAt = (index: number) => items.find((item) => item.kind === 'entry' && item.entry.index === index && item.entry.turn === 2);
    expect(entryAt(5)).toMatchObject({ entry: { role: 'command', text: '/cost', notice: null } });
    expect(entryAt(6)).toMatchObject({ entry: { role: 'command_output', text: 'Total cost: $0.42' } });
    expect(entryAt(7)).toMatchObject({
      entry: {
        role: 'notice',
        text: 'Parse is called from 3 files.',
        notice: { status: 'completed', summary: 'Agent "Find callers of Parse" completed', toolUses: 33, durationMs: 555586 },
      },
    });
    expect(entryAt(8)).toMatchObject({
      entry: { role: 'notice', text: '', notice: { status: null, summary: 'Background command "make verify" failed (exit code 2)', toolUses: null, durationMs: null } },
    });
  });

  it('reads the task_id of a notice', () => {
    const notice = { notice: { summary: 'Agent done', task_id: 'a1b2c3', tool_uses: 1 } };
    expect(parseEntry({ index: 0, role: 'notice', text: '', turn: 1, ...notice })?.notice)
      .toEqual({ status: null, summary: 'Agent done', taskId: 'a1b2c3', toolUses: 1, durationMs: null });
    expect(parseEntry({ index: 0, role: 'notice', text: '', turn: 1, notice: { summary: 's', extra: 1 } })?.notice?.taskId).toBeNull();
  });

  it('reads the entries of a conversation_entries answer', () => {
    const end = frames.find((frame) => frame.kind === 'end' && frame.end.ok?.entries?.length === 2)!;
    const { entries, turns } = parseConversationEntries(end.end.ok);
    expect(entries.map((entry) => entry.index)).toEqual([0, 1]);
    expect(turns).toEqual([]);
  });
});

describe('the pinned subagents frames', () => {
  const frames = protocolFrames('16-subagents');

  it('reads each whole list, a nested sub-agent with its parent, and what a running one does now', () => {
    const items = frames.filter((frame) => frame.kind === 'item' && 'subagents' in frame.item).map((frame) => parseConversationItem(frame.item));
    expect(items).toEqual([
      {
        kind: 'subagents', list: [
          { thread: 'a7c3e9d2b14f', parent: null, title: 'Find callers of Parse', name: 'Explore', running: true, tools: 4, now: { tool: 'Bash', summary: 'rg -n Parse' } },
          { thread: 'b19e04c2d77a', parent: 'a7c3e9d2b14f', title: 'Read the parser tests', name: 'general-purpose', running: true, tools: 1, now: null },
        ],
      },
      {
        kind: 'subagents', list: [
          { thread: 'a7c3e9d2b14f', parent: null, title: 'Find callers of Parse', name: 'Explore', running: true, tools: 6, now: null },
          { thread: 'b19e04c2d77a', parent: 'a7c3e9d2b14f', title: 'Read the parser tests', name: 'general-purpose', running: false, tools: 3, now: null },
        ],
      },
    ]);
    expect(() => parseConversationItem({ subagents: [{ thread: 'a', title: '', name: 'x', running: 'yes', tools: 0 }] })).toThrow('subagents[0].running');
  });
});

describe('the pinned tasks frames', () => {
  const frames = protocolFrames('17-tasks');

  it('reads each whole list of the shells and Monitors that run, a sub-agent’s task with its owner, and an empty list', () => {
    const items = frames.filter((frame) => frame.kind === 'item' && 'tasks' in frame.item).map((frame) => parseConversationItem(frame.item));
    expect(items).toEqual([
      {
        kind: 'tasks', list: [
          { id: 'bsh1', owner: null, kind: 'shell', title: 'make test' },
          { id: 'mon1', owner: 'a7c3e9d2b14f', kind: 'monitor', title: 'Watch the build log' },
        ],
      },
      { kind: 'tasks', list: [{ id: 'mon1', owner: 'a7c3e9d2b14f', kind: 'monitor', title: 'Watch the build log' }] },
    ]);
    expect(parseConversationItem({ tasks: [] })).toEqual({ kind: 'tasks', list: [] });
    expect(() => parseConversationItem({ tasks: [{ id: 'x', kind: 'shell' }] })).toThrow('tasks[0].title');
    // A kind that this phone does not know is not listed: a newer Host may send one.
    expect(parseConversationItem({ tasks: [{ id: 'x', kind: 'cron', title: 't' }, { id: 'y', kind: 'shell', title: 'u' }] }))
      .toEqual({ kind: 'tasks', list: [{ id: 'y', owner: null, kind: 'shell', title: 'u' }] });
  });
});

it('reads the Turn Spans in the pinned range reply and its Entries', () => {
  const end = protocolFrames('11-turn-spans').find((frame) => frame.kind === 'end');
  expect(parseConversationEntries(end?.end.ok)).toMatchObject({
    entries: [{ index: 0, turn: 1 }],
    turns: [{ turn: 1, ended: Date.parse('2026-12-03T18:27:52.572Z'), durationMs: 32328, end: 'done' }],
  });
});

describe('parseConversationItem', () => {
  const entry = { index: 1, role: 'assistant', text: 'hi', turn: 1 };

  it('gives no row for an unknown role, marker kind or item, and never throws', () => {
    expect(parseConversationItem({ entry: { ...entry, role: 'thinking' } })).toBeNull();
    expect(parseConversationItem({ marker: { before: 2, kind: 'rewound' } })).toBeNull();
    expect(parseConversationItem({ typing: {} })).toBeNull();
    expect(parseConversationEntries({ entries: [{ ...entry, role: 'thinking' }, entry] }).entries).toHaveLength(1);
  });

  it('reads a notice with only its summary, and refuses one without', () => {
    expect(parseEntry({ ...entry, role: 'notice', notice: { summary: 'done' } }))
      .toMatchObject({ role: 'notice', notice: { status: null, summary: 'done', toolUses: null, durationMs: null } });
    expect(() => parseEntry({ ...entry, role: 'notice', notice: { status: 'completed' } })).toThrow('entry.notice.summary: expected a string');
    expect(parseEntry(entry)).toMatchObject({ notice: null });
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

describe('the pinned Approval frames', () => {
  const approvals = approvalFrames.filter((frame) => frame.kind === 'item' && 'approval' in frame.item).map((frame) => parseConversationItem(frame.item));

  it('parses every item of the Approval subscription', () => {
    const items = approvalFrames.filter((frame) => frame.kind === 'item');
    expect(items.map((frame) => parseConversationItem(frame.item)?.kind)).toEqual(items.map((frame) => Object.keys(frame.item)[0]));
    expect(approvals.map((item) => item?.kind === 'approval' && item.approval.kind)).toEqual(['tool', 'question', 'plan', 'question', 'tool', 'question']);
  });

  it('reads a tool Approval with its options in order, the effects of "Always allow…" and no description', () => {
    expect(approvals[0]).toEqual({
      kind: 'approval',
      approval: {
        id: '0a1b2c3d', kind: 'tool', title: 'Allow Bash: touch x?', body: 'Make the file x', call: 'toolu_01Ah7Qm2', thread: null,
        terminal: 'live', questions: [],
        options: [
          { id: 'allow', label: 'Allow once', style: 'primary', takesText: false, confirm: false, toTerminal: false, effects: [], description: null },
          {
            id: 'always', label: 'Always allow…', style: 'normal', takesText: false, confirm: true, toTerminal: false,
            effects: ['Always allow `Bash(touch:*)` in this project, for you'], description: null,
          },
          { id: 'deny', label: 'Deny…', style: 'destructive', takesText: true, confirm: false, toTerminal: false, effects: [], description: null },
          { id: 'terminal', label: 'Answer in Terminal', style: 'normal', takesText: false, confirm: false, toTerminal: true, effects: [], description: null },
        ],
      },
    });
  });

  it('reads the questions of a question Approval with each label\'s description, multi and other', () => {
    const asks = approvals[3]!;
    if (asks.kind !== 'approval') throw new Error('not an Approval');
    expect(asks.approval.questions.map(({ id, text, multi, other }) => ({ id, text, multi, other }))).toEqual([
      { id: '0', text: 'Which colour?', multi: false, other: true },
      { id: '1', text: 'Which sizes?', multi: true, other: true },
    ]);
    expect(asks.approval.questions[1]!.options.map((option) => [option.label, option.description])).toEqual([
      ['Small', 'Small paint'], ['Medium', 'Medium paint'], ['Large', 'Large paint'],
    ]);
  });

  it('reads a plan with its text and its two options', () => {
    expect(approvals[2]).toMatchObject({
      approval: { kind: 'plan', body: '# Plan\n\n1. Make the file x', options: [{ id: 'change', takesText: true }, { id: 'terminal', toTerminal: true }] },
    });
  });

  it('reads a Codex tool Approval that the terminal waits for, and a read-only Codex question', () => {
    expect(approvals[4]).toMatchObject({
      approval: {
        kind: 'tool', title: 'Run `touch x`?', terminal: 'blocked', questions: [],
        options: [{ id: 'allow', style: 'primary' }, { id: 'deny', takesText: true }, { id: 'terminal', toTerminal: true }],
      },
    });
    expect(approvals[5]).toMatchObject({
      approval: {
        kind: 'question', title: 'Codex asks', body: 'Which colour?\n• Red: Choose red.\n• Blue: Choose blue.', terminal: 'live',
        questions: [], options: [{ id: 'terminal', label: 'Answer in Terminal', toTerminal: true }],
      },
    });
  });

  it('keeps an Approval of a kind it does not know, read-only, and an empty description as none', () => {
    const base = { id: 'a', title: 't', body: '', call: null, thread: null, terminal: 'live', questions: [] };
    const option = { id: 'o', label: 'O', style: 'shiny', takes_text: false, confirm: false, to_terminal: true, description: '' };
    expect(parseConversationItem({ approval: { ...base, kind: 'mood', options: [option] } })).toMatchObject({
      approval: { kind: null, options: [{ style: 'normal', description: null, effects: [] }] },
    });
    expect(() => parseConversationItem({ approval: { ...base, kind: 'tool', options: [{ ...option, effects: [1] }] } }))
      .toThrow('approval.options[0].effects[0]: expected a string');
  });

  it('reads who closed an Approval, and a closer it does not know as none', () => {
    expect(parseConversationItem({ approval_closed: { id: 'a', by: 'terminal' } })).toEqual({ kind: 'approval_closed', id: 'a', by: 'terminal' });
    expect(parseConversationItem({ approval_closed: { id: 'a', by: 'robot' } })).toEqual({ kind: 'approval_closed', id: 'a', by: null });
  });
});

describe('an Agent with its own Chat Adapter', () => {
  const items = () => frames.filter((frame) => frame.kind === 'item').flatMap((frame) => parseConversationItem(frame.item) ?? []);

  it('reads the pinned head of a named Agent: its verbs, and the failure of its Adapter that waits for a restart', () => {
    expect(items().find((item) => item.kind === 'head' && item.head.id === 'm-1')).toEqual({
      kind: 'head',
      head: {
        agent: 'membr', id: 'm-1', starting: false, count: 4, status: 'working', now: null, approvals: [], verbs: ['say'],
        adapterFailure: { reason: 'The Adapter exited with status 1: boom', restarts: true },
        sendOff: null,
        autoReview: false,
      },
    });
  });

  it('reads a head from an old Host as one with no verbs and no failure, and drops a verb this phone does not know', () => {
    const head = { agent: 'claude', id: 'c1', count: 0, status: null, approvals: [] };
    expect(parseConversationItem({ head })).toMatchObject({ head: { verbs: [], adapterFailure: null } });
    expect(parseConversationItem({ head: { ...head, verbs: ['answer', 'say', 'dance'] } })).toMatchObject({ head: { verbs: ['say'] } });
    expect(parseConversationItem({ head: { ...head, adapter_failure: 'The Adapter cannot start' } }))
      .toMatchObject({ head: { adapterFailure: { reason: 'The Adapter cannot start', restarts: false } } });
  });

  it('reads why the Pane takes no input, and a head that does not say it as one that takes input', () => {
    const head = { agent: 'claude', id: 'c1', count: 0, status: 'working', approvals: [] };
    expect(parseConversationItem({ head: { ...head, send_off: 'Claude Code shows its agent list' } }))
      .toMatchObject({ head: { sendOff: 'Claude Code shows its agent list', adapterFailure: null } });
    expect(parseConversationItem({ head })).toMatchObject({ head: { sendOff: null } });
  });

  it('reads that the reviewer of the Agent decides, and a head that does not say it as one where it does not', () => {
    const head = { agent: 'codex', id: 'c1', count: 0, status: 'working', approvals: [] };
    expect(parseConversationItem({ head: { ...head, auto_review: true } })).toMatchObject({ head: { status: 'working', autoReview: true } });
    expect(parseConversationItem({ head })).toMatchObject({ head: { autoReview: false } });
  });

  it('reads a head that says the Agent has not reported yet, with no id, and a head that does not say it as one that has', () => {
    const head = { agent: 'claude', id: null, count: 0, status: null, approvals: [] };
    expect(parseConversationItem({ head: { ...head, starting: true } })).toMatchObject({ head: { agent: 'claude', id: null, starting: true } });
    expect(parseConversationItem({ head })).toMatchObject({ head: { starting: false } });
    expect(() => parseConversationItem({ head: { ...head, starting: 'yes' } })).toThrow('head.starting');
  });

  it('reads every Thread of a call, and the one thread of a Host from before the list', () => {
    const one = { id: 'store-reader', kind: 'membr', title: 'store-reader' };
    const two = { id: 'log-reader', kind: 'membr', title: 'log-reader' };
    const call = { index: 5320, role: 'tool_call', tool: 'spawn', call: 'toolu_1', text: '{}', turn: 5112 };
    expect(parseEntry({ ...call, threads: [one, two], thread: one })?.threads).toEqual([one, two]);
    expect(parseEntry({ ...call, thread: one })?.threads).toEqual([one]);
    expect(parseEntry(call)?.threads).toEqual([]);
    expect(() => parseEntry({ ...call, threads: [one, { id: 'x' }] })).toThrow('entry.threads[1].kind');
  });
});
