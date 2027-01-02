/**
 * What the Host Server says about one Agent conversation, in the keyed items
 * of a `conversation` subscription, as the phone holds it. The contract is
 * the "Conversation Feed contract" of `.scratch/chat-view/spec.md`; the wire
 * frames are pinned in `src/ssh/__fixtures__/host-server/8-conversation`.
 */

import { array, number, object, string } from '@/topics/json-shape';

export type EntryRole = 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'command' | 'command_output' | 'notice' | 'recap';
/** A user Entry that the app draws as a Marker. */
export type EntryMeta = 'compact_summary' | 'interrupt';
export type MarkerKind = 'compacted' | 'resumed' | 'aborted' | 'api_error';
export type AgentStatus = 'working' | 'blocked' | 'done' | 'failed';
type TurnEnd = 'done' | 'failed' | 'aborted';

/** The names of the built-in Agents. An Agent with its own Chat Adapter uses its id. */
const AGENT_NAMES = new Map([
  ['claude', 'Claude Code'], ['codex', 'Codex'], ['opencode', 'OpenCode'], ['pi', 'Pi'],
]);

export function agentName(agent: string): string {
  return AGENT_NAMES.get(agent) ?? agent;
}

/** A sub-agent that a `tool_call` Entry started. `kind` is its Agent's name. */
export interface EntryThread {
  id: string;
  kind: string;
  title: string;
}

/** What a `notice` Entry says about a background task that ended. Its `Entry.text` is the task's result. */
export interface EntryNotice {
  status: string | null;
  summary: string;
  /** The id of the thread whose task ended. Null from a Host that does not send it. */
  taskId: string | null;
  toolUses: number | null;
  durationMs: number | null;
}

export type BackgroundTaskKind = 'shell' | 'monitor';

/**
 * A background shell or Monitor of a Pane's Agent that runs now (ADR 0137 of the desktop). The `tasks` item holds
 * all of them, and the phone counts and lists them as they are.
 */
export interface BackgroundTask {
  id: string;
  /** The `thread` of the sub-agent that started it. Null for a task of the Pane's own Agent. */
  owner: string | null;
  kind: BackgroundTaskKind;
  title: string;
}

/**
 * One sub-agent of a Pane's conversation, at any depth, as the Host says it stands (ADR 0131 of the desktop). The
 * `subagents` item holds all of them, and the phone draws them as they are: it has no rule of its own.
 */
export interface Subagent {
  /** The id of the sub-agent's conversation: `EntryThread.id`. */
  thread: string;
  /** The sub-agent that started this one. Null for a sub-agent of the Pane's Agent. */
  parent: string | null;
  title: string;
  /** The kind of sub-agent that its call asked for, else the Agent's name. */
  name: string;
  running: boolean;
  /** The tool calls of its own Transcript that have their result. */
  tools: number;
  /** The call that runs now and its summary. Null while it thinks, and when it does not run. */
  now: { tool: string; summary: string } | null;
}

/** One row of the Transcript. Its `index` never changes. Thinking never arrives. */
export interface Entry {
  index: number;
  at: string | null;
  role: EntryRole;
  tool: string | null;
  text: string;
  /** The vendor call id that links a `tool_result` to its `tool_call`. */
  call: string | null;
  /** On a `tool_call`: the sub-agents it started, in the order it started them. One call can start several. */
  threads: readonly EntryThread[];
  /** The full length of `text` in UTF-8 bytes when the Host clipped it. */
  clipped: number | null;
  meta: EntryMeta | null;
  /** Which user turn the Entry belongs to. */
  turn: number;
  /** Only on a `notice` Entry. */
  notice: EntryNotice | null;
}

/** A line between Entries, with no index of its own. */
export interface Marker {
  before: number;
  kind: MarkerKind;
  at: string | null;
}

export interface EndedTurnSpan {
  turn: number;
  started: number;
  ended: number;
  durationMs: number | null;
  end: TurnEnd;
}

export type TurnSpan = EndedTurnSpan | { turn: number; started: number; ended: null };

/** A conversation_entries reply, with the Turn Spans that touch its Entries. */
export interface ConversationEntries {
  entries: readonly Entry[];
  turns: readonly TurnSpan[];
}

/**
 * Where the Pane's Agent stands. `agent` null: no Agent in the Pane now.
 * `id` null: the Agent has no conversation yet. A new `id` means that every
 * Entry held is of another conversation.
 */
export interface Head {
  agent: string | null;
  id: string | null;
  /** The Agent has not reported yet: `agent` is its kind and `id` may still be null. */
  starting: boolean;
  count: number;
  status: AgentStatus | null;
  /** The Host's clock, in milliseconds since the epoch, when it sent this head. */
  now: number | null;
  /** The ids of the open Approvals. */
  approvals: string[];
  /** The requests past the base that the Agent's Chat Adapter takes. Empty from a Host or an Adapter that names none. */
  verbs: readonly HeadVerb[];
  /** Set while the Agent's Chat Adapter cannot run. */
  adapterFailure: AdapterFailure | null;
  /**
   * Why the Pane takes no input for the conversation, which itself goes on: Claude Code shows its list of sessions, say.
   * Null when it takes input, and from a Host that does not say.
   */
  sendOff: string | null;
  /** With `status` working: the Agent's own reviewer decides on a request now, so the user has nothing to answer. */
  autoReview: boolean;
}

/** A request that an Agent's Chat Adapter takes. `say`: typed text goes to the Agent as a Say, not as a paste. */
export type HeadVerb = 'say';

/** Why the Agent's Chat Adapter cannot run, with the last line of its stderr, and whether the Host waits to start it again. */
export interface AdapterFailure {
  reason: string;
  restarts: boolean;
}

export type ApprovalKind = 'tool' | 'question' | 'plan';
export type OptionStyle = 'primary' | 'normal' | 'destructive';

export interface ApprovalOption {
  id: string;
  label: string;
  style: OptionStyle;
  /** Opens a text field. */
  takesText: boolean;
  /** Needs a second tap. */
  confirm: boolean;
  /** Hands the Approval to the terminal. */
  toTerminal: boolean;
  /** What the option changes past this Approval, one plain line for each change. A line can hold markdown code spans. */
  effects: string[];
  /** What the option means, in the Agent's words, or null for none. */
  description: string | null;
}

export interface ApprovalQuestion {
  id: string;
  text: string;
  options: ApprovalOption[];
  multi: boolean;
  other: boolean;
}

export interface Approval {
  id: string;
  /** Null for a kind this phone does not know: its card is read-only and sends the user to the terminal. */
  kind: ApprovalKind | null;
  title: string;
  body: string;
  call: string | null;
  thread: EntryThread | null;
  terminal: 'live' | 'blocked';
  options: ApprovalOption[];
  questions: ApprovalQuestion[];
}

export type ApprovalClosedBy = 'chat' | 'terminal' | 'timeout' | 'interrupt';

/** One `item` of a conversation subscription. */
export type ConversationItem =
  | { kind: 'head'; head: Head }
  | { kind: 'entry'; entry: Entry }
  | { kind: 'marker'; marker: Marker }
  | { kind: 'turn'; turn: TurnSpan }
  /** The whole list of the Pane's sub-agents: it replaces the one before. */
  | { kind: 'subagents'; list: Subagent[] }
  /** The whole list of the Pane's background tasks that run: it replaces the one before. */
  | { kind: 'tasks'; list: BackgroundTask[] }
  | { kind: 'approval'; approval: Approval }
  | { kind: 'approval_closed'; id: string; by: ApprovalClosedBy | null };

const ROLES: readonly EntryRole[] = ['user', 'assistant', 'tool_call', 'tool_result', 'command', 'command_output', 'notice', 'recap'];
const METAS: readonly EntryMeta[] = ['compact_summary', 'interrupt'];
const MARKER_KINDS: readonly MarkerKind[] = ['compacted', 'resumed', 'aborted', 'api_error'];
const STATUSES: readonly AgentStatus[] = ['working', 'blocked', 'done', 'failed'];
const TURN_ENDS: readonly TurnEnd[] = ['done', 'failed', 'aborted'];
const APPROVAL_KINDS: readonly ApprovalKind[] = ['tool', 'question', 'plan'];
const OPTION_STYLES: readonly OptionStyle[] = ['primary', 'normal', 'destructive'];
const CLOSED_BY: readonly ApprovalClosedBy[] = ['chat', 'terminal', 'timeout', 'interrupt'];
const VERBS: readonly HeadVerb[] = ['say'];

/** The member of `known` that `value` is, or null for a value a newer Host may send. */
function oneOf<T extends string>(known: readonly T[], value: unknown): T | null {
  return known.find((each) => each === value) ?? null;
}

function optionalString(value: unknown, at: string): string | null {
  return value === undefined || value === null ? null : string(value, at);
}

function bool(value: unknown, at: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${at}: expected a boolean`);
  return value;
}

function threadOf(value: unknown, at: string): EntryThread {
  const thread = object(value, at);
  return { id: string(thread.id, `${at}.id`), kind: string(thread.kind, `${at}.kind`), title: string(thread.title, `${at}.title`) };
}

function parseThread(value: unknown, at: string): EntryThread | null {
  return value === undefined || value === null ? null : threadOf(value, at);
}

/** An Entry's sub-agents: its `threads`, else the one `thread` that a Host from before `threads` sends. */
function parseThreads(entry: Record<string, unknown>, at: string): EntryThread[] {
  if (entry.threads !== undefined && entry.threads !== null) {
    return array(entry.threads, `${at}.threads`).map((thread, i) => threadOf(thread, `${at}.threads[${i}]`));
  }
  const thread = parseThread(entry.thread, `${at}.thread`);
  return thread === null ? [] : [thread];
}

function optionalNumber(value: unknown, at: string): number | null {
  return value === undefined || value === null ? null : number(value, at);
}

function parseNotice(value: unknown, at: string): EntryNotice | null {
  if (value === undefined || value === null) return null;
  const notice = object(value, at);
  return {
    status: optionalString(notice.status, `${at}.status`),
    summary: string(notice.summary, `${at}.summary`),
    taskId: optionalString(notice.task_id, `${at}.task_id`),
    toolUses: optionalNumber(notice.tool_uses, `${at}.tool_uses`),
    durationMs: optionalNumber(notice.duration_ms, `${at}.duration_ms`),
  };
}

/**
 * One Entry. Throws with the path of the first wrong field. An unknown `role`
 * gives null, so that a newer Host's new kind of row shows as no row.
 */
export function parseEntry(value: unknown, at = 'entry'): Entry | null {
  const entry = object(value, at);
  const role = oneOf(ROLES, entry.role);
  const index = number(entry.index, `${at}.index`);
  if (role === null) {
    string(entry.role, `${at}.role`);
    return null;
  }
  return {
    index,
    at: optionalString(entry.at, `${at}.at`),
    role,
    tool: optionalString(entry.tool, `${at}.tool`),
    text: string(entry.text, `${at}.text`),
    call: optionalString(entry.call, `${at}.call`),
    threads: parseThreads(entry, at),
    clipped: optionalNumber(entry.clipped, `${at}.clipped`),
    meta: oneOf(METAS, entry.meta),
    turn: number(entry.turn, `${at}.turn`),
    notice: parseNotice(entry.notice, `${at}.notice`),
  };
}

export function parseConversationEntries(json: unknown): ConversationEntries {
  const answer = object(json, 'answer');
  return {
    entries: array(answer.entries, 'entries').flatMap((value, i) => parseEntry(value, `entries[${i}]`) ?? []),
    turns: answer.turns == null ? [] : array(answer.turns, 'turns').flatMap((value, i) => parseTurn(value, `turns[${i}]`) ?? []),
  };
}

function parseMarker(value: unknown): Marker | null {
  const marker = object(value, 'marker');
  const before = number(marker.before, 'marker.before');
  const kind = oneOf(MARKER_KINDS, marker.kind);
  if (kind === null) {
    string(marker.kind, 'marker.kind');
    return null;
  }
  return { before, kind, at: optionalString(marker.at, 'marker.at') };
}

function parseTime(value: unknown, at: string): number {
  const time = Date.parse(string(value, at));
  if (!Number.isFinite(time)) throw new Error(`${at}: expected a date and time`);
  return time;
}

function parseTurn(value: unknown, at: string): TurnSpan | null {
  const span = object(value, at);
  const turn = number(span.turn, `${at}.turn`);
  const started = parseTime(span.started, `${at}.started`);
  if (span.ended == null) return { turn, started, ended: null };
  const end = oneOf(TURN_ENDS, span.end);
  if (end === null) return null;
  return {
    turn, started, ended: parseTime(span.ended, `${at}.ended`),
    durationMs: optionalNumber(span.duration_ms, `${at}.duration_ms`),
    end,
  };
}

const TASK_KINDS: readonly BackgroundTaskKind[] = ['shell', 'monitor'];

/** A task of a kind that this phone does not know gives null: a newer Host may send one, and it is not listed. */
function parseTask(value: unknown, at: string): BackgroundTask | null {
  const task = object(value, at);
  const kind = oneOf(TASK_KINDS, task.kind);
  const parsed = { id: string(task.id, `${at}.id`), owner: optionalString(task.owner, `${at}.owner`), title: string(task.title, `${at}.title`) };
  return kind && { ...parsed, kind };
}

function parseSubagent(value: unknown, at: string): Subagent {
  const subagent = object(value, at);
  const now = subagent.now === undefined || subagent.now === null ? null : object(subagent.now, `${at}.now`);
  return {
    thread: string(subagent.thread, `${at}.thread`),
    parent: optionalString(subagent.parent, `${at}.parent`),
    title: string(subagent.title, `${at}.title`),
    name: string(subagent.name, `${at}.name`),
    running: bool(subagent.running, `${at}.running`),
    tools: number(subagent.tools, `${at}.tools`),
    now: now === null ? null : { tool: string(now.tool, `${at}.now.tool`), summary: optionalString(now.summary, `${at}.now.summary`) ?? '' },
  };
}

function parseHead(value: unknown): Head {
  const head = object(value, 'head');
  const status = head.status === null ? null : string(head.status, 'head.status');
  return {
    agent: head.agent === null ? null : string(head.agent, 'head.agent'),
    id: head.id === null ? null : string(head.id, 'head.id'),
    starting: head.starting === undefined ? false : bool(head.starting, 'head.starting'),
    count: number(head.count, 'head.count'),
    status: oneOf(STATUSES, status),
    now: head.now == null ? null : parseTime(head.now, 'head.now'),
    approvals: array(head.approvals, 'head.approvals').map((id, i) => string(id, `head.approvals[${i}]`)),
    // A verb that this phone does not know is not offered.
    verbs: head.verbs === undefined ? [] : array(head.verbs, 'head.verbs').flatMap((verb) => oneOf(VERBS, verb) ?? []),
    adapterFailure: head.adapter_failure === undefined || head.adapter_failure === null ? null : {
      reason: string(head.adapter_failure, 'head.adapter_failure'),
      restarts: head.adapter_restarts === undefined ? false : bool(head.adapter_restarts, 'head.adapter_restarts'),
    },
    sendOff: head.send_off == null ? null : string(head.send_off, 'head.send_off'),
    autoReview: head.auto_review === undefined ? false : bool(head.auto_review, 'head.auto_review'),
  };
}

function parseOption(value: unknown, at: string): ApprovalOption {
  const option = object(value, at);
  return {
    id: string(option.id, `${at}.id`),
    label: string(option.label, `${at}.label`),
    style: oneOf(OPTION_STYLES, option.style) ?? 'normal',
    takesText: bool(option.takes_text, `${at}.takes_text`),
    confirm: bool(option.confirm, `${at}.confirm`),
    toTerminal: bool(option.to_terminal, `${at}.to_terminal`),
    effects: option.effects === undefined ? [] : array(option.effects, `${at}.effects`).map((line, i) => string(line, `${at}.effects[${i}]`)),
    description: optionalString(option.description, `${at}.description`) || null,
  };
}

function parseOptions(value: unknown, at: string): ApprovalOption[] {
  return array(value, at).map((option, i) => parseOption(option, `${at}[${i}]`));
}

function parseApproval(value: unknown): Approval {
  const approval = object(value, 'approval');
  const kind = oneOf(APPROVAL_KINDS, string(approval.kind, 'approval.kind'));
  const terminal = string(approval.terminal, 'approval.terminal');
  return {
    id: string(approval.id, 'approval.id'),
    kind,
    title: string(approval.title, 'approval.title'),
    body: string(approval.body, 'approval.body'),
    call: optionalString(approval.call, 'approval.call'),
    thread: parseThread(approval.thread, 'approval.thread'),
    terminal: terminal === 'blocked' ? 'blocked' : 'live',
    options: parseOptions(approval.options, 'approval.options'),
    questions: array(approval.questions, 'approval.questions').map((value, i) => {
      const at = `approval.questions[${i}]`;
      const question = object(value, at);
      return {
        id: string(question.id, `${at}.id`),
        text: string(question.text, `${at}.text`),
        options: parseOptions(question.options, `${at}.options`),
        multi: bool(question.multi, `${at}.multi`),
        other: bool(question.other, `${at}.other`),
      };
    }),
  };
}

/**
 * Parses one `item` once, at the boundary. Throws with the path of the first
 * wrong field of a known item. An item, role or marker kind that this phone
 * does not know gives null and never throws, because a newer Host may send
 * one. An Approval of a kind it does not know still comes, with `kind` null:
 * the Agent waits for it, so its card says to answer in the terminal.
 */
export function parseConversationItem(json: unknown): ConversationItem | null {
  const item = object(json, 'item');
  if ('head' in item) return { kind: 'head', head: parseHead(item.head) };
  if ('entry' in item) {
    const entry = parseEntry(item.entry);
    return entry && { kind: 'entry', entry };
  }
  if ('marker' in item) {
    const marker = parseMarker(item.marker);
    return marker && { kind: 'marker', marker };
  }
  if ('turn' in item) {
    const turn = parseTurn(item.turn, 'turn');
    return turn && { kind: 'turn', turn };
  }
  if ('subagents' in item) return { kind: 'subagents', list: array(item.subagents, 'subagents').map((each, i) => parseSubagent(each, `subagents[${i}]`)) };
  if ('tasks' in item) return { kind: 'tasks', list: array(item.tasks, 'tasks').flatMap((each, i) => parseTask(each, `tasks[${i}]`) ?? []) };
  if ('approval' in item) return { kind: 'approval', approval: parseApproval(item.approval) };
  if ('approval_closed' in item) {
    const closed = object(item.approval_closed, 'approval_closed');
    return { kind: 'approval_closed', id: string(closed.id, 'approval_closed.id'), by: oneOf(CLOSED_BY, closed.by) };
  }
  return null;
}
