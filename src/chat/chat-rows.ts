import { agentName, type AgentStatus, type BackgroundTask, type EndedTurnSpan, type Entry, type EntryNotice, type EntryThread, type MarkerKind, type Subagent, type TurnSpan } from './conversation';
import type { ConversationState } from './conversation-store';
import { pendingLine, type PendingMessage } from './pending';

/** A row of the Chat View, oldest first. `key` is stable while the conversation grows. */
export type ChatRow =
  | { kind: 'user'; key: string; entry: Entry }
  | { kind: 'assistant'; key: string; entry: Entry }
  /** A tool call with its result once it came. `call` is null for a result whose call the phone does not hold. */
  | { kind: 'tool'; key: string; call: Entry | null; result: Entry | null; nested?: true }
  /**
   * One sub-agent that a tool call started: a call that started several has a row for each, which share its
   * result. A tap opens the sub-agent's own chat. `notice` is the last task notification of its thread, and
   * `subagent` what the Host's list says of it: null when the list does not have it, or the Host sent none.
   */
  | {
    kind: 'thread'; key: string; call: Entry; thread: EntryThread; result: Entry | null; notice: EntryNotice | null;
    subagent: Subagent | null;
  }
  | { kind: 'marker'; key: string; marker: MarkerKind }
  | { kind: 'turn'; key: string; span: EndedTurnSpan }
  /** A slash command or a `!` shell command that the user ran: a monospace user bubble. */
  | { kind: 'command'; key: string; entry: Entry }
  /** What a command printed, closed after a few lines. Never made for an empty output. */
  | { kind: 'commandOutput'; key: string; entry: Entry }
  /** A finished background task, as one line. A tap opens its result. */
  | { kind: 'notice'; key: string; entry: Entry; notice: EntryNotice }
  /** What Claude Code wrote about the work while the user was away: its whole text, in a quiet style. */
  | { kind: 'recap'; key: string; entry: Entry }
  /** A run of two or more tool rows, closed or open. The members draw as they do alone. */
  | { kind: 'toolGroup'; key: string; members: ToolRow[] }
  /** A Pending Message: a dimmed user bubble with its line under it, such as "Sending…". */
  | { kind: 'pending'; key: string; text: string; line: string };

export type ToolRow = Extract<ChatRow, { kind: 'tool' }>;
export type ThreadRow = Extract<ChatRow, { kind: 'thread' }>;

/** What an Entry that the Host marked `meta` stands for. */
const META_MARKER = { compact_summary: 'compacted', interrupt: 'aborted' } as const satisfies Record<NonNullable<Entry['meta']>, MarkerKind>;

/**
 * The rows of a conversation. A tool call and its result, linked by `call`,
 * are one row at the call's place. A Marker sits before the Entry it names. A
 * user Entry with a `meta` is part of its Marker line and no bubble: it draws
 * as the Marker, and a Marker of the same kind just before it is that line.
 * The Pending Messages come last, after the Entries. `subagents` is the
 * Host's list of the Pane's sub-agents, which a sub-agent's chat reads too.
 */
export function chatRows(
  conversation: Pick<ConversationState, 'entries' | 'markers'> & Partial<Pick<ConversationState, 'agent' | 'subagents' | 'turns'>>,
  pending: readonly PendingMessage[] = [],
): ChatRow[] {
  const rows: ChatRow[] = [];
  const results = new Map<string, Entry>();
  const lastEntryOfTurn = new Map<number, number>();
  for (const entry of conversation.entries) {
    if (entry.role === 'tool_result' && entry.call !== null) results.set(entry.call, entry);
    // A recap comes minutes after its turn ended, so the turn line stays above it.
    if (entry.role !== 'recap' && conversation.turns?.[entry.turn]?.ended != null) lastEntryOfTurn.set(entry.turn, entry.index);
  }
  const calls = new Set(conversation.entries.flatMap((entry) => (entry.role === 'tool_call' && entry.call !== null ? [entry.call] : [])));
  const subagentOf = new Map((conversation.subagents ?? []).map((subagent) => [subagent.thread, subagent]));
  // A task notice names its thread by id: the thread's row says how its task ended.
  const noticeOf = new Map<string, EntryNotice>();
  for (const entry of conversation.entries) {
    if (entry.role === 'notice' && entry.notice?.taskId != null) noticeOf.set(entry.notice.taskId, entry.notice);
  }
  const markersBefore = new Map<number, MarkerKind[]>();
  for (const { before, kind } of conversation.markers) markersBefore.set(before, [...(markersBefore.get(before) ?? []), kind]);

  for (const entry of conversation.entries) {
    const markers = markersBefore.get(entry.index) ?? [];
    const metaMarker = entry.meta === null ? null : META_MARKER[entry.meta];
    for (const kind of markers) if (kind !== metaMarker) rows.push({ kind: 'marker', key: `marker ${entry.index} ${kind}`, marker: kind });
    switch (entry.role) {
      case 'user':
        if (metaMarker !== null) rows.push({ kind: 'marker', key: `marker ${entry.index} ${metaMarker}`, marker: metaMarker });
        else rows.push({ kind: 'user', key: `entry ${entry.index}`, entry });
        break;
      case 'assistant':
        rows.push({ kind: 'assistant', key: `entry ${entry.index}`, entry });
        break;
      case 'tool_call': {
        const result = entry.call === null ? null : (results.get(entry.call) ?? null);
        if (entry.threads.length === 0) rows.push({ kind: 'tool', key: `entry ${entry.index}`, call: entry, result });
        entry.threads.forEach((thread, at) => rows.push({
          kind: 'thread', key: at === 0 ? `entry ${entry.index}` : `entry ${entry.index} thread ${at}`, call: entry, thread, result,
          notice: noticeOf.get(thread.id) ?? null, subagent: subagentOf.get(thread.id) ?? null,
        }));
        break;
      }
      case 'command':
        rows.push({ kind: 'command', key: `entry ${entry.index}`, entry });
        break;
      case 'command_output':
        if (entry.text.trim() !== '') rows.push({ kind: 'commandOutput', key: `entry ${entry.index}`, entry });
        break;
      case 'notice':
        rows.push({ kind: 'notice', key: `entry ${entry.index}`, entry, notice: entry.notice ?? PLAIN_NOTICE });
        break;
      case 'recap':
        rows.push({ kind: 'recap', key: `entry ${entry.index}`, entry });
        break;
      case 'tool_result':
        // Drawn with its call. Alone only when its call is not held (before the first Entry the phone has).
        if (entry.call === null || !calls.has(entry.call)) rows.push({ kind: 'tool', key: `entry ${entry.index}`, call: null, result: entry });
        break;
    }
    const span = conversation.turns?.[entry.turn];
    if (span?.ended != null && lastEntryOfTurn.get(entry.turn) === entry.index) {
      rows.push({ kind: 'turn', key: `turn ${span.turn}`, span });
    }
  }
  // A Marker after the last Entry: the Transcript ends on it.
  const end = (conversation.entries[conversation.entries.length - 1]?.index ?? -1) + 1;
  for (const kind of markersBefore.get(end) ?? []) rows.push({ kind: 'marker', key: `marker ${end} ${kind}`, marker: kind });
  for (const message of pending) {
    rows.push({ kind: 'pending', key: `pending ${message.id}`, text: message.text, line: pendingLine(message, conversation.agent ?? null) });
  }
  return rows;
}

/** The line of a `notice` Entry that came without its `notice` object. */
const PLAIN_NOTICE: EntryNotice = { status: null, summary: 'Background task finished', taskId: null, toolUses: null, durationMs: null };

/** The Entry index that a tool row starts at: its call's, or its result's when the call is not held. */
function firstIndex(row: ToolRow): number {
  return (row.call ?? row.result)!.index;
}

/**
 * Every run of two or more tool rows, with no other row between them, as one
 * Tool group. A thread row ends a run, as does any other row. The key is
 * that of the run's first Entry, so it holds while the run grows. A lone tool
 * row stays a tool row.
 */
export function groupToolRows(rows: readonly ChatRow[]): ChatRow[] {
  const grouped: ChatRow[] = [];
  let run: ToolRow[] = [];
  const endRun = () => {
    if (run.length === 1) grouped.push(run[0]);
    else if (run.length > 1) grouped.push({ kind: 'toolGroup', key: `group ${firstIndex(run[0])}`, members: run });
    run = [];
  };
  for (const row of rows) {
    if (row.kind === 'tool') run.push(row);
    else {
      endRun();
      grouped.push(row);
    }
  }
  endRun();
  return grouped;
}

/** A row that draws the same as before: the same Entries, since an Entry never changes under its index. */
export function sameRow(a: ChatRow, b: ChatRow): boolean {
  if (a.kind !== b.kind || a.key !== b.key) return false;
  if (a.kind === 'toolGroup' && b.kind === 'toolGroup') {
    return a.members.length === b.members.length && a.members.every((member, i) => sameRow(member, b.members[i]));
  }
  if (a.kind === 'tool' && b.kind === 'tool') return a.call === b.call && a.result === b.result && a.nested === b.nested;
  if (a.kind === 'thread' && b.kind === 'thread') return a.call === b.call && a.result === b.result && a.notice === b.notice && a.subagent === b.subagent;
  if ('entry' in a && 'entry' in b) return a.entry === b.entry;
  if (a.kind === 'turn' && b.kind === 'turn') return a.span === b.span;
  if (a.kind === 'pending' && b.kind === 'pending') return a.text === b.text && a.line === b.line;
  return true;
}

/** The rows to draw: each Tool group is its header row, then its members, marked `nested`, while its key is in `open`. */
export function flattenGroups(rows: readonly ChatRow[], open: ReadonlySet<string>): ChatRow[] {
  return rows.flatMap((row): ChatRow[] => {
    if (row.kind !== 'toolGroup' || !open.has(row.key)) return [row];
    return [row, ...row.members.map((member): ToolRow => ({ ...member, nested: true }))];
  });
}

function usedTools(count: number): string {
  return `Used ${count === 1 ? '1 tool' : `${count} tools`}`;
}

export interface ToolGroupLine {
  /** "Used 5 tools, now using Bash", or "Used 5 tools" when none runs. */
  title: string;
  /** The running call's summary, or the tools used as "Read ×3 · Grep · Edit". */
  detail: string;
}

/**
 * The words of a Tool group's header. The running tool is the last member
 * with no result; the tools done are the others. The names of the tools
 * used come in the order first seen, with "×k" for a tool used k > 1 times.
 */
export function toolGroupLine(members: readonly ToolRow[]): ToolGroupLine {
  const last = members[members.length - 1];
  const running = last.result === null ? last : null;
  const done = members.length - (running === null ? 0 : 1);
  const used = usedTools(done);
  if (running !== null) {
    return {
      title: `${used}, now using ${running.call?.tool ?? 'Tool'}`,
      detail: running.call === null ? '' : toolSummary(running.call.text),
    };
  }
  const counts = new Map<string, number>();
  for (const member of members) {
    const name = member.call?.tool ?? 'Tool';
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return { title: used, detail: [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name)).join(' · ') };
}

/** Whether the Host's list says that the sub-agent of a thread row runs. A thread that the list does not have does not run. */
export function threadRunning(row: ThreadRow): boolean {
  return row.subagent?.running ?? false;
}

/** How many of each thing run, as the Status row counts them. */
export interface ActiveCounts {
  subagents: number;
  shells: number;
  monitors: number;
}

/** What runs, at every depth, by the Host's lists (ADR 0131, ADR 0137 of the desktop). None runs with no list. */
export function activeCounts(subagents: readonly Subagent[] | null, tasks: readonly BackgroundTask[] | null): ActiveCounts {
  return {
    subagents: subagents?.filter((subagent) => subagent.running).length ?? 0,
    shells: tasks?.filter((task) => task.kind === 'shell').length ?? 0,
    monitors: tasks?.filter((task) => task.kind === 'monitor').length ?? 0,
  };
}

/** One row of the sheet that the Status row opens: a sub-agent, or a task that runs, `depth` levels right. */
export type SheetRow =
  /** A running sub-agent, or a parent that does not run with something that runs under it. */
  | { kind: 'subagent'; subagent: Subagent; depth: number }
  | { kind: 'task'; task: BackgroundTask; depth: number; /** "shell · make test" */ words: string };

/**
 * The rows of the sheet: the Pane's own tasks first, then each running sub-agent with its tasks one level deeper and
 * its sub-agents after them, depth first. A sub-agent that does not run is listed when a sub-agent or a task under it
 * runs, so nothing is out of its place. A parent that the list does not have puts its sub-agent at the top, and an
 * owner that it does not have puts its task at the top, so each counted task has its row.
 */
export function sheetRows(subagents: readonly Subagent[] | null, tasks: readonly BackgroundTask[] | null): SheetRow[] {
  const list = subagents ?? [];
  const known = new Set(list.map((subagent) => subagent.thread));
  const placed = (id: string | null) => (id !== null && known.has(id) ? id : null);
  const children = new Map<string | null, Subagent[]>();
  for (const subagent of list) {
    const parent = placed(subagent.parent);
    children.set(parent, [...(children.get(parent) ?? []), subagent]);
  }
  const owned = new Map<string | null, BackgroundTask[]>();
  for (const task of tasks ?? []) {
    const owner = placed(task.owner);
    owned.set(owner, [...(owned.get(owner) ?? []), task]);
  }
  const taskRow = (task: BackgroundTask, depth: number): SheetRow => ({ kind: 'task', task, depth, words: `${task.kind} · ${task.title}` });
  const runs = (subagent: Subagent): boolean =>
    subagent.running || (owned.get(subagent.thread) ?? []).length > 0 || (children.get(subagent.thread) ?? []).some(runs);
  const under = (parent: string | null, depth: number): SheetRow[] =>
    (children.get(parent) ?? []).filter(runs).flatMap((subagent): SheetRow[] => [
      { kind: 'subagent', subagent, depth },
      ...(owned.get(subagent.thread) ?? []).map((task) => taskRow(task, depth + 1)),
      ...under(subagent.thread, depth + 1),
    ]);
  return [...(owned.get(null) ?? []).map((task) => taskRow(task, 0)), ...under(null, 0)];
}

/**
 * What a running sub-agent does, in a Tool group's words: "Used 12 tools, now using Bash" and the call's summary.
 * Null when it does not run, or has used no tool and runs none: then it is only "working".
 */
export function subagentActivityLine(subagent: Subagent | null): ToolGroupLine | null {
  if (subagent === null || !subagent.running || (subagent.tools === 0 && subagent.now === null)) return null;
  const used = usedTools(subagent.tools);
  return subagent.now === null ? { title: used, detail: '' } : { title: `${used}, now using ${subagent.now.tool}`, detail: subagent.now.summary };
}

/** The notice row's trailing words: "33 tools · 9 min", whatever the usage says. */
export function noticeUsage(notice: EntryNotice): string {
  const parts: string[] = [];
  if (notice.toolUses !== null) parts.push(notice.toolUses === 1 ? '1 tool' : `${notice.toolUses} tools`);
  if (notice.durationMs !== null) parts.push(`${Math.max(1, Math.round(notice.durationMs / 60_000))} min`);
  return parts.join(' · ');
}

/** A command's output closes after this many lines. */
export const OUTPUT_LINES = 3;

export const MARKER_TEXT: Record<MarkerKind, string> = {
  compacted: 'context compacted',
  resumed: 'resumed',
  aborted: 'aborted',
  api_error: 'API error',
};

/** The size of a text as the Host counted it: its UTF-8 bytes, the full length when it was clipped. */
export function textBytes(entry: Entry): number {
  return entry.clipped ?? utf8Length(entry.text);
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What a thread row says, as "Agent · Explore", the sub-agent's description, and "38 tool calls". */
export interface ThreadLine {
  /** The tool and the sub-agent's type, or its name when the call names no type. */
  name: string;
  /** The description the sub-agent was started with, when `name` does not already say it. */
  title: string;
  /** How many tools the sub-agent used, when its result says it. */
  toolUses: number | null;
}

/**
 * The thread row's words. The type is the call input's `subagent_type`
 * (Claude Code); the tool count is the `tool_uses` of the `<usage>` block
 * that Claude Code puts at the end of a sub-agent's result. A clipped result
 * lost its end, so it has no count.
 */
export function threadLine({ call, thread, result }: Pick<ThreadRow, 'call' | 'thread' | 'result'>): ThreadLine {
  const type = inputField(call.text, 'subagent_type');
  const named = type ?? (thread.title || thread.kind);
  const name = [call.tool ?? 'Agent', named].filter((part) => part !== '').join(' · ');
  const title = type === null ? '' : thread.title;
  const uses = result === null ? undefined : /<usage>[\s\S]*?\btool_uses:\s*(\d+)/.exec(result.text)?.[1];
  return { name, title, toolUses: uses === undefined ? null : Number(uses) };
}

/**
 * What ends a thread row's line: "working" while it runs and has no activity line, nothing more while it runs, else
 * the usage its last task notice gave, the tool count of its result, or nothing. A sub-agent that woke after its
 * notice runs again, so the list's word comes before the notice's.
 */
export function threadTrail(row: ThreadRow): string {
  if (threadRunning(row)) return subagentActivityLine(row.subagent) === null ? 'working' : '';
  const usage = row.notice === null ? '' : noticeUsage(row.notice);
  if (usage !== '') return usage;
  const { toolUses } = threadLine(row);
  return toolUses !== null ? toolUsesText(toolUses) : '';
}

export function toolUsesText(count: number): string {
  return count === 1 ? '1 tool call' : `${count} tool calls`;
}

/** One string field of a tool call's JSON input, or null. */
function inputField(input: string, field: string): string | null {
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const value: unknown = (parsed as Record<string, unknown>)[field];
    return typeof value === 'string' && value !== '' ? value : null;
  } catch {
    return null;
  }
}

/**
 * A long text cut into pieces of about `size` UTF-16 units, each ending at a
 * line end when one is near, so that a list can mount only the pieces on
 * screen. The pieces joined are the text.
 */
export function textPieces(text: string, size = 4096): string[] {
  const pieces: string[] = [];
  let start = 0;
  while (text.length - start > size) {
    let end = text.lastIndexOf('\n', start + size - 1);
    if (end < start + size / 2) end = start + size;
    else end += 1;
    // Never between the two halves of a surrogate pair.
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    pieces.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}

/** The input fields that say most about a tool call, in the order a summary looks for them. */
const SUMMARY_FIELDS = ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'cmd'] as const;

/** One line for a tool call's input, which is a JSON object as text: its most telling field, or the text as is. */
export function toolSummary(input: string, limit = 120): string {
  let line = input;
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const fields = parsed as Record<string, unknown>;
      const field = SUMMARY_FIELDS.find((name) => typeof fields[name] === 'string')
        ?? Object.keys(fields).find((name) => typeof fields[name] === 'string');
      if (field !== undefined) line = fields[field] as string;
    }
  } catch {
    // Not JSON: the text is the summary.
  }
  const flat = line.replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  // The cut can fall inside an emoji: half of one is no character, and goes.
  return `${flat.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

export const STATUS_WORD: Record<AgentStatus, string> = { working: 'working', blocked: 'blocked', done: 'done', failed: 'failed' };

const TURN_WORD: Record<EndedTurnSpan['end'], string> = { done: 'Worked', failed: 'Failed after', aborted: 'Stopped after' };

export function turnLine(span: EndedTurnSpan): string {
  const seconds = Math.floor(Math.max(0, span.durationMs ?? (span.ended - span.started)) / 1_000);
  const minutes = Math.floor(seconds / 60);
  const duration = seconds < 60 ? `${seconds} s` : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  const ended = new Date(span.ended).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${TURN_WORD[span.end]} ${duration} · ${ended}`;
}

/** How long ago, as the Status row says it. */
export function formatSince(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/**
 * The Agent, its Status and the time since it changed, or "Auto-review" while its own reviewer decides. What runs
 * comes last: "1 sub-agent · 2 shells · 1 monitor active", each part only when its count is not 0.
 */
export function statusLine({ agent, status, autoReview = false, since, now, active = NOTHING_ACTIVE }: Pick<ConversationState, 'agent' | 'status'> & {
  autoReview?: boolean;
  since: number;
  now: number;
  active?: ActiveCounts;
}): string {
  const name = agent === null ? '' : `${agentName(agent)} · `;
  const line = status === null ? 'No turn yet' : `${name}${STATUS_WORD[status]} · ${autoReview ? 'Auto-review' : formatSince(now - since)}`;
  const words = activeWords(active);
  return words === '' ? line : `${line} · ${words}`;
}

/** "1 sub-agent · 2 shells · 1 monitor active": each part only when its count is not 0. Empty when all are 0. */
export function activeWords(active: ActiveCounts): string {
  const part = (count: number, noun: string) => (count === 0 ? [] : [`${count} ${noun}${count === 1 ? '' : 's'}`]);
  const parts = [...part(active.subagents, 'sub-agent'), ...part(active.shells, 'shell'), ...part(active.monitors, 'monitor')];
  return parts.length === 0 ? '' : `${parts.join(' · ')} active`;
}

const NOTHING_ACTIVE: ActiveCounts = { subagents: 0, shells: 0, monitors: 0 };

/**
 * When the Status began, in the Host's clock. A working Status dates from
 * the current turn. Other Statuses date from the last activity. A recap is
 * none: Claude Code writes it minutes after the Agent stopped.
 */
export function statusBeganAt({ status, entries, markers, turns }: Pick<ConversationState, 'status' | 'entries' | 'markers' | 'turns'>, now: number): number {
  if (status === 'working') {
    let last: TurnSpan | undefined;
    for (const span of Object.values(turns)) {
      if (span !== undefined && (last === undefined || span.turn > last.turn)) last = span;
    }
    if (last?.ended === null) return last.started;
    const prompt = entries.findLast((entry) => entry.role === 'user' && entry.meta === null);
    const at = Date.parse(prompt?.at ?? '');
    return Number.isNaN(at) ? now : at;
  }
  let latest = Date.parse(entries.findLast((entry) => entry.role !== 'recap')?.at ?? '');
  for (const marker of markers) {
    const at = Date.parse(marker.at ?? '');
    if (!Number.isNaN(at) && (Number.isNaN(latest) || at > latest)) latest = at;
  }
  return Number.isNaN(latest) ? now : latest;
}
