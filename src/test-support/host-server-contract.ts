import { HostServerError, type HostServer } from '@/ssh/host-server';
import { PROTOCOLS, type HostServerCall } from '@/ssh/host-server-channel';
import type { TopicId } from '@/topics/environment';
import { cardTarget, type BoardCard } from '@/topics/board-card';
import { environmentRequest, type EnvironmentCommand, type WriteTarget } from '@/topics/host-write-request';
import {
  actionCommand, addSessionCommand, changeCommand, createCommand, dropCommand, forgetCommand, newSessionCommand, settleCommand, wakeCommand,
} from '@/topics/host-writes';
import { newRequestId, type RequestId } from '@/topics/request';
import { sessionPathRowsJson } from '@/topics/session-paths';
import type { CardAction } from '@/topics/topic-action';
import type { Drop } from '@/topics/topic-drop';
import type { Wake } from '@/topics/wake-topic';

import {
  boardPush,
  fakeHostServer,
  hostFailure,
  offeredSession,
  refused,
  sessionPathChoicesJson,
  snapshotPush,
  storedTabs,
  topicPush,
} from './fake-host-server';

/**
 * The contract between the fake Host Server of the Jest tests and a real
 * `muxify server`: one script of phone messages, with the shape of what each
 * one gets back. `src/test-support/fake-host-server.test.ts` runs it on
 * `fakeHostServer`, set up as the Jest tests set it up, and
 * `e2e/host-server-contract.test.ts` runs it on a real server in a throwaway
 * tmux server. When the fake lies, the first fails; when the real server
 * changes, the second does, and the fake changes with the contract.
 *
 * A shape names the types and keys of a frame, not its values: ids, paths
 * and times differ on each run. An object has exactly the keys its shape
 * names, so a key that only one side sends fails. A step that checks what
 * the Host kept of an earlier write also names values, in `values`.
 */

/** The problems of a value at `at`, or none when it has the shape. */
export type Shape = ((value: unknown, at: string) => string[]) & { optional?: true };

function describe(value: unknown): string {
  const json = JSON.stringify(value) ?? String(value);
  return json.length > 60 ? `${json.slice(0, 57)}...` : json;
}

function kind(name: string, test: (value: unknown) => boolean): Shape {
  return (value, at) => (test(value) ? [] : [`${at}: expected ${name}, got ${describe(value)}`]);
}

export const text = kind('a string', (value) => typeof value === 'string');
export const count = kind('a number', (value) => typeof value === 'number');
export const flag = kind('a boolean', (value) => typeof value === 'boolean');
export const none = kind('null', (value) => value === null);
/** Any value: a part of a frame that the phone does not read. */
export const unchecked: Shape = () => [];
export const exactly = (expected: string | number | boolean | null) => kind(JSON.stringify(expected), (value) => value === expected);

/** The first of `shapes` that fits; when none does, the problems of the one that came closest. */
export function anyOf(...shapes: Shape[]): Shape {
  return (value, at) => {
    const each = shapes.map((shape) => shape(value, at));
    return each.some((problems) => problems.length === 0) ? [] : each.reduce((best, next) => (next.length < best.length ? next : best));
  };
}

export const nullable = (shape: Shape) => anyOf(none, shape);

/** A key that one frame has and another frame of the same kind does not. */
export function optional(shape: Shape): Shape {
  return Object.assign((value: unknown, at: string) => shape(value, at), { optional: true as const });
}

export function listOf(shape: Shape): Shape {
  return (value, at) => (Array.isArray(value)
    ? value.flatMap((item, index) => shape(item, `${at}[${index}]`))
    : [`${at}: expected a list, got ${describe(value)}`]);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object with exactly these keys: a key the frame lacks fails, and so does a key the shape does not name. */
export function record(fields: Record<string, Shape>): Shape {
  return (value, at) => {
    if (!isObject(value)) return [`${at}: expected an object, got ${describe(value)}`];
    const problems: string[] = [];
    for (const [key, shape] of Object.entries(fields)) {
      if (key in value) problems.push(...shape(value[key], `${at}.${key}`));
      else if (!shape.optional) problems.push(`${at}: no \`${key}\``);
    }
    for (const key of Object.keys(value)) {
      if (!(key in fields)) problems.push(`${at}: \`${key}\` is not in the contract`);
    }
    return problems;
  };
}

/** An object whose keys are ids, each with a value of this shape. */
export function mapOf(shape: Shape): Shape {
  return (value, at) => (isObject(value)
    ? Object.entries(value).flatMap(([key, item]) => shape(item, `${at}.${key}`))
    : [`${at}: expected an object, got ${describe(value)}`]);
}

/** What one step got: the link's state after `hello`, a request's `ok`, a subscription's first item, or an error. */
export type Outcome =
  | { state: unknown }
  | { ok: unknown }
  | { first: unknown }
  | { error: { code: string; message: string; topic_failure?: unknown } };

/** A request that ends with this `ok`. */
export const answers = (shape: Shape) => record({ ok: shape });
/** A subscription whose first item has this shape. */
export const pushesFirst = (shape: Shape) => record({ first: shape });
/**
 * A request or subscription that ends with this error code. With a
 * `topicFailure` kind, the error is a refusal of the Topic records, with its
 * `topic_failure`; without one, the error has none.
 */
export function fails(code: string, topicFailure?: string): Shape {
  return record({
    error: record({
      code: exactly(code),
      message: text,
      ...(topicFailure === undefined ? {} : { topic_failure: record({ kind: exactly(topicFailure), message: text, phase: text }) }),
    }),
  });
}

/** What the Host has for the script, on both sides: on the real side the e2e test makes each of them. */
export interface ContractWorld {
  /** A Session Path folder of the Config, and a second one. */
  folder: string;
  another: string;
  /** A folder that does not exist. */
  missing: string;
  /** A folder outside the Session Paths, for a Session in no Topic. */
  loose: string;
  /** The name of a tmux Session. */
  session: string;
  /** A Window whose Browser has stored Tabs, a Window with none, and a Window that is gone. */
  tabsWindow: string;
  plainWindow: string;
  goneWindow: string;
  /**
   * Stops the Host's tmux server and starts it again with the one Session
   * `session`, as a restart of tmux on the Host does: every Session is gone,
   * and the Host's server links start again. The fake has nothing to stop.
   */
  restartHost(): Promise<void>;
}

/** What a step keeps of its outcome for the steps after it. */
export interface Kept {
  /** The Topic that the Host Writes made. */
  topic?: string;
  /** The Request id of that `create`. */
  request?: string;
  /** What `topic_choices` offered for Settle. */
  choices?: object[];
  /** The id of each card or Session the Board steps named, by its name: a Topic's, a tmux Session's, or a Dormant card's. */
  ids?: Record<string, string>;
}

type FakeHostServer = ReturnType<typeof fakeHostServer>;

/** What the phone sends in a step. */
export type Message = { request: object } | { subscribe: object } | { state: true } | { restartHost: true };

export interface ContractStep {
  /** What the step proves, as the failure names it. */
  name: string;
  send(world: ContractWorld, kept: Kept): Message;
  /**
   * Sets up a new fake for this step, the way a Jest test does: with the
   * builders that the tests use. A step without it checks what the fake does
   * when a test sets nothing.
   */
  fake?(fake: FakeHostServer, world: ContractWorld, kept: Kept): void;
  expect: Shape;
  /**
   * The problems of the values in the outcome, for a step that checks what
   * the Host kept of an earlier one: values the run itself chose, as a
   * Topic's title, and not the ids and times that differ.
   */
  values?(outcome: Outcome, world: ContractWorld): string[];
  /** Keeps a part of the outcome, such as the new Topic's id. */
  keep?(outcome: Outcome, kept: Kept): void;
}

export interface ContractGroup {
  name: string;
  steps: ContractStep[];
}

/** The first item of a subscription, which is then cancelled. */
function firstItem(server: HostServer, payload: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let heard = false;
    let call: HostServerCall<unknown> | undefined;
    call = server.subscribe(payload, (item) => {
      if (heard) return;
      heard = true;
      resolve(item);
      call?.cancel();
    });
    if (heard) call.cancel();
    call.then(() => reject(new Error('the subscription ended before its first item')), reject);
  });
}

async function outcomeOf(server: HostServer, message: Message): Promise<Outcome> {
  try {
    if ('state' in message) return { state: server.state() };
    if ('restartHost' in message) throw new Error('a restart is not a message');
    if ('request' in message) return { ok: await server.request(message.request) };
    return { first: await firstItem(server, message.subscribe) };
  } catch (error) {
    if (!(error instanceof HostServerError)) throw error;
    return { error: { code: error.code, message: error.message, ...(error.topic_failure === undefined ? {} : { topic_failure: error.topic_failure }) } };
  }
}

/**
 * Runs the steps of `group` in order, each on the server that `serverFor`
 * gives for it, and returns every problem, each named `<group> / <step>`.
 */
export async function runContract(
  group: ContractGroup,
  world: ContractWorld,
  kept: Kept,
  serverFor: (step: ContractStep) => HostServer,
): Promise<string[]> {
  const problems: string[] = [];
  for (const step of group.steps) {
    const message = step.send(world, kept);
    let outcome: Outcome;
    if ('restartHost' in message) {
      await world.restartHost();
      outcome = { ok: {} };
    } else outcome = await outcomeOf(serverFor(step), message);
    const found = [...step.expect(outcome, 'outcome'), ...(step.values?.(outcome, world) ?? [])];
    problems.push(...found.map((problem) => `${group.name} / ${step.name}: ${problem}`));
    step.keep?.(outcome, kept);
  }
  return problems;
}

// The frames.

/** A Browser Tab in a Window of a push. */
const shownTab = record({ active: flag, title: text, url: text });
/** An Agent of a Window: a new Host lists them, `[]` for none; an older Host sends no key (ADR 0129 D7 of the desktop). */
const windowAgent = record({
  pane: text, kind: text, phase: anyOf(exactly('starting'), exactly('running')), conversation: nullable(text), since: nullable(count),
});
const window = {
  active: flag, agents: optional(listOf(windowAgent)), browser_tabs: listOf(shownTab), id: text, index: count, mark: nullable(unchecked), name: text,
};
/** The Host still sends each Topic's `tags` and the Config's `tags`; the phone ignores them, so they are listed and not checked. */
const topicFields = { id: text, label: text, note: nullable(text), state: text, tags: unchecked };
const topicCard = record({
  kind: exactly('topic'),
  mark: nullable(unchecked),
  sessions: listOf(text),
  topic: record(topicFields),
});

/** A live Board Session's card, and a Dormant one's, which a tmux restart leaves. */
const sessionCard = record({ kind: exactly('session'), mark: nullable(unchecked), sessions: listOf(text) });
const dormantSessionCard = record({ kind: exactly('dormant_session'), id: text, name: text, sessions: listOf(text) });
const boardCard = anyOf(topicCard, sessionCard, dormantSessionCard);

const snapshot = record({
  no_topic: listOf(text),
  pinned: listOf(boardCard),
  sessions: listOf(record({ activity: count, id: text, mark: nullable(unchecked), name: text, topic: nullable(text), windows: listOf(record(window)) })),
  sidebar: record({ sessions: flag, topics: flag }),
  tags: unchecked,
  unpinned: record({ kind: exactly('bench_line'), above: listOf(boardCard), below: listOf(boardCard) }),
});

/** `hello`, `ping`, the first `snapshot`, and what the server does with a message it does not know. */
export const HELLO: ContractGroup = {
  name: 'hello',
  steps: [
    {
      name: 'the link is live on the newest protocol, with Go to, the conversation and Topic Windows',
      send: () => ({ state: true }),
      expect: record({
        state: record({ kind: exactly('live'), build: text, protocol: exactly(PROTOCOLS.highest), goTo: exactly(true), conversation: exactly(true), topicWindows: exactly(true) }),
      }),
    },
    { name: '`ping` answers {}', send: () => ({ request: { ping: {} } }), expect: answers(record({})) },
    { name: 'a request it does not know', send: () => ({ request: { no_such_request: {} } }), expect: fails('unsupported') },
    {
      name: 'the first `snapshot` item',
      send: () => ({ subscribe: { snapshot: {} } }),
      fake: (fake, world) => {
        fake.pushes.snapshot = snapshotPush({ sessions: [{ id: '$0', name: world.session }] });
      },
      expect: pushesFirst(snapshot),
    },
    { name: 'a subscription it does not know', send: () => ({ subscribe: { no_such_subscription: {} } }), expect: fails('unsupported') },
  ],
};

const topicDetail = record({
  topic: record({
    ...topicFields,
    created_at: nullable(text),
    slug: text,
    title: text,
    sessions: listOf(record({
      base_name: text,
      directory: text,
      id: text,
      name: text,
      windows: listOf(record({
        ...window,
        panes: listOf(record({
          active: flag, agent: nullable(unchecked), command: text, id: text, index: count, label: text, path: text, window_id: text,
        })),
      })),
      worktree: nullable(unchecked),
    })),
  }),
});

/** The `ok` of `topic_choices`: the Sessions that Settle or Forget offers. */
const choices = answers(record({
  sessions: listOf(record({
    disposition: text,
    id: text,
    name: text,
    remove_worktree: flag,
    reviewed_windows: mapOf(listOf(text)),
    worktree: optional(record({ repository_path: text, path: text, branch: nullable(text) })),
  })),
}));

/** The `ok` of a Host Write that changed a Topic. */
const topicChanged = answers(record({ changed: record({ created: flag, topic_id: text }) }));

/** The `ok` of a write that makes a Session: `add_session` and `reopen` (in a Topic) and `new_session` (in none). */
const sessionMade = (inTopic: boolean) => answers(record({
  changed: record({
    created: flag,
    pane: text,
    session: text,
    session_name: text,
    shown: record({ window: record({ id: text }) }),
    window: text,
    ...(inTopic ? { topic_id: text } : {}),
  }),
}));

/** One `environment` request, with a new Request id. */
function write(command: object, topic?: string, request: string = newRequestId()): Message {
  return writeTo(command, topic === undefined ? undefined : { topic: topic as TopicId }, request);
}

/** One `environment` request on a target that is not always a Topic. */
function writeTo(command: object, target?: WriteTarget, request: string = newRequestId()): Message {
  return {
    request: environmentRequest({
      command: command as Record<string, unknown>,
      ...(target === undefined ? {} : { target }),
      request: request as RequestId,
    }),
  };
}

/** The Host Writes of the Board, the Topic Screen and New Topic, and what the Host pushes after them. */
export const HOST_WRITES: ContractGroup = {
  name: 'Host Writes',
  steps: [
    {
      name: '`create` makes a Topic with the Request\'s id',
      send: (_world, kept) => {
        kept.request = newRequestId();
        return write(createCommand('Contract'), undefined, kept.request);
      },
      expect: answers(record({ changed: record({ created: flag, shown: record({ empty_topic: record({ id: text }) }), topic_id: text }) })),
      keep: (outcome, kept) => {
        kept.topic = ((outcome as { ok?: { changed?: { topic_id?: string } } }).ok?.changed?.topic_id);
      },
    },
    {
      name: 'the first `topic` item of the new Topic has the title of `create`',
      send: (_world, kept) => ({ subscribe: { topic: { id: kept.topic } } }),
      fake: (fake, _world, kept) => {
        fake.pushes.topic = topicPush(kept.topic!, 'Contract');
      },
      expect: pushesFirst(topicDetail),
      values: (outcome) => {
        const topic = (outcome as { first?: { topic?: { title?: unknown } } }).first?.topic;
        const stored = { title: topic?.title };
        const sent = { title: 'Contract' };
        return JSON.stringify(stored) === JSON.stringify(sent) ? [] : [`outcome.first.topic: expected ${describe(sent)}, got ${describe(stored)}`];
      },
    },
    {
      name: 'the same Request id with other arguments is a clash',
      send: (_world, kept) => write(createCommand('Contract other'), undefined, kept.request),
      fake: (fake) => {
        fake.answer = () => { throw refused('The Request is the id of an earlier environment create with other arguments.', 'request_clash'); };
      },
      expect: fails('failed', 'request_clash'),
    },
    { name: '`rename`', send: (_world, kept) => write(changeCommand({ field: 'title', title: 'Contract 2' }), kept.topic), expect: topicChanged },
    { name: '`note`', send: (_world, kept) => write(changeCommand({ field: 'note', note: 'a note' }), kept.topic), expect: topicChanged },
    {
      name: '`add_session` makes a Session in the Topic',
      send: (world, kept) => write(addSessionCommand({ directory: world.folder, worktree: null }, { chosenName: 'contract' }), kept.topic),
      expect: sessionMade(true),
    },
    { name: '`new_session` makes a Session in no Topic', send: (world) => write(newSessionCommand(world.loose, 'contract-free')), expect: sessionMade(false) },
    {
      name: 'Mark as Read on the Topic\'s card',
      send: (_world, kept) => write(actionCommand('mark-read', 'topic'), kept.topic),
      expect: answers(record({ read_changed: record({ pane_ids: listOf(text), topic_ids: listOf(text) }) })),
    },
    {
      name: 'the `snapshot` has the Topic\'s card',
      send: () => ({ subscribe: { snapshot: {} } }),
      fake: (fake, world, kept) => {
        fake.pushes.snapshot = snapshotPush({
          topics: [{ id: kept.topic!, label: 'Contract 2', state: 'live' }],
          sessions: [{ id: '$0', name: world.session }, { id: '$1', name: 'contract/contract-2', topic: kept.topic }],
        });
      },
      expect: pushesFirst(snapshot),
    },
    {
      name: 'the first `topic` item is the Topic with its Sessions',
      send: (_world, kept) => ({ subscribe: { topic: { id: kept.topic } } }),
      fake: (fake, _world, kept) => {
        fake.pushes.topic = topicPush(kept.topic!, 'Contract 2', [{ id: '$1', name: 'contract/contract-2' }]);
      },
      expect: pushesFirst(topicDetail),
    },
    {
      name: 'the first `topic` item of a Topic that is gone is null',
      send: () => ({ subscribe: { topic: { id: 'no-such-topic' } } }),
      fake: (fake) => {
        fake.pushes.topic = null;
      },
      expect: pushesFirst(none),
    },
    {
      name: '`topic_choices` offers the Topic\'s Sessions for Settle',
      send: (_world, kept) => ({ request: { topic_choices: { action: 'settle', target: { topic: { id: kept.topic } } } } }),
      fake: (fake) => {
        fake.answer = () => ({ sessions: [offeredSession({ id: '$1', name: 'contract/contract-2' })] });
      },
      expect: choices,
      keep: (outcome, kept) => {
        kept.choices = (outcome as { ok?: { sessions?: object[] } }).ok?.sessions ?? [];
      },
    },
    { name: '`settle` with the offered Sessions', send: (_world, kept) => write(settleCommand(kept.choices ?? [], false), kept.topic), expect: topicChanged },
    { name: '`reopen` of the settled Topic opens its Session again', send: (_world, kept) => write(wakeCommand('reopen'), kept.topic), expect: sessionMade(true) },
    {
      name: 'a write to a Topic that is not open is refused',
      send: () => write(wakeCommand('reopen'), 'no-such-topic'),
      fake: (fake) => {
        fake.answer = () => { throw refused('No open Topic matches no-such-topic.', 'topic_unavailable'); };
      },
      expect: fails('failed', 'topic_unavailable'),
    },
  ],
};

const pathFields = {
  also_in: listOf(record({ id: text, label: text })),
  directory: text,
  kind: text,
  label: text,
  last_visit: nullable(text),
  name: text,
  worktree: nullable(record({ path: text, branch: nullable(text) })),
};
const rankedPaths = answers(record({ rows: listOf(record(pathFields)) }));

/** Go to's rows, Add a Session's folder choices, and the visits that rank them. */
export const GO_TO: ContractGroup = {
  name: 'Go to',
  steps: [
    { name: '`visit_session_path` of a folder', send: (world) => ({ request: { visit_session_path: { folder: world.folder } } }), expect: answers(record({})) },
    {
      name: '`visit_session_path` of a folder that does not exist fails',
      send: (world) => ({ request: { visit_session_path: { folder: world.missing } } }),
      fake: (fake, world) => {
        fake.on.visit_session_path = () => { throw hostFailure(`no directory '${world.missing}'`); };
      },
      expect: fails('failed'),
    },
    { name: '`visit_session` of a Session', send: (world) => ({ request: { visit_session: { session: world.session } } }), expect: answers(record({})) },
    {
      name: '`session_paths` ranks every Session Path',
      send: () => ({ request: { session_paths: {} } }),
      fake: (fake, world) => {
        fake.on.session_paths = () => sessionPathRowsJson([
          { kind: 'session_path', name: 'folder', label: 'folder', directory: world.folder, worktree: null, alsoIn: [], lastVisit: '2026-12-05T10:00:00Z' },
          { kind: 'session_path', name: 'another', label: 'another', directory: world.another, worktree: null, alsoIn: [{ id: 't1', label: 'Topic' }], lastVisit: null },
        ]);
      },
      expect: rankedPaths,
    },
    {
      name: '`session_paths` ranks the Session Paths that match a text',
      send: () => ({ request: { session_paths: { query: 'anoth' } } }),
      fake: (fake, world) => {
        fake.on.session_paths = () => sessionPathRowsJson([
          { kind: 'session_path', name: 'another', label: 'another', directory: world.another, worktree: null, alsoIn: [], lastVisit: null },
        ]);
      },
      expect: rankedPaths,
    },
    {
      name: '`session_paths` of a Topic lists its folder choices',
      send: (_world, kept) => ({ request: { session_paths: { topic: kept.topic } } }),
      fake: (fake, world, kept) => {
        fake.on.session_paths = () => sessionPathChoicesJson({ id: kept.topic!, label: 'Contract 2' }, [
          { kind: 'session_path', name: 'folder', label: 'folder', directory: world.folder, worktree: null, alsoIn: [], inThisTopic: true },
        ], [{ id: '$0', name: world.session, directory: world.loose }]);
      },
      expect: answers(record({
        rows: listOf(record({ ...pathFields, in_this_topic: flag })),
        sessions: listOf(record({ directory: text, id: text, name: text, topic: nullable(text) })),
        topic: record({ id: text, label: text }),
      })),
    },
    {
      name: '`mark_read` of a Topic',
      send: (_world, kept) => ({ request: { mark_read: { topics: [kept.topic] } } }),
      expect: answers(record({})),
    },
  ],
};

const storedTab = record({ active: flag, id: text, title: text, url: text });

/** The Browser Tabs that the Title Sheet lists for a Window. */
export const BROWSER_TABS: ContractGroup = {
  name: 'Browser Tabs',
  steps: [
    {
      name: '`browser_tabs` of a Window with stored Tabs',
      send: (world) => ({ request: { browser_tabs: { window: world.tabsWindow } } }),
      fake: (fake) => {
        fake.on.browser_tabs = () => storedTabs(['http://100.101.102.103:8080/', 'https://github.com/'], 0);
      },
      expect: answers(listOf(storedTab)),
    },
    { name: '`browser_tabs` of a Window with none', send: (world) => ({ request: { browser_tabs: { window: world.plainWindow } } }), expect: answers(listOf(storedTab)) },
    {
      name: '`browser_tabs` of a Window that is gone fails',
      send: (world) => ({ request: { browser_tabs: { window: world.goneWindow } } }),
      fake: (fake, world) => {
        fake.on.browser_tabs = () => { throw hostFailure(`no tmux Window or Pane '${world.goneWindow}'`); };
      },
      expect: fails('failed'),
    },
  ],
};

/** The chunks of an Attachment upload. */
export const UPLOADS: ContractGroup = {
  name: 'uploads',
  steps: [
    { name: 'the first chunk', send: () => ({ request: { upload: { name: 'contract.bin', offset: 0, data: 'AAEC', last: false } } }), expect: answers(record({ path: text })) },
    { name: 'the last chunk', send: () => ({ request: { upload: { name: 'contract.bin', offset: 3, data: 'AwQ=', last: true } } }), expect: answers(record({ path: text })) },
    {
      name: 'the first chunk of a second upload',
      send: () => ({ request: { upload: { name: 'overlap.bin', offset: 0, data: 'AAEC', last: false } } }),
      expect: answers(record({ path: text })),
    },
    {
      name: 'a chunk that overlaps the bytes written fails',
      send: () => ({ request: { upload: { name: 'overlap.bin', offset: 1, data: 'AQ==', last: true } } }),
      fake: (fake) => {
        fake.on.upload = () => { throw hostFailure('a chunk of overlap.bin at 1 overlaps the 3 bytes written'); };
      },
      expect: fails('failed'),
    },
    { name: 'a name that is no file name is invalid', send: () => ({ request: { upload: { name: 'a/b.bin', offset: 0, data: 'AA==', last: true } } }), expect: fails('invalid') },
  ],
};


// The Board writes.

/** What the Board writes keep of the Board: its cards in order, and the Sessions that run, as the names of `bw…` cards. */
export interface BoardLayout {
  /** Pinned, above the Bench line, below it (the Bench), each as names split by spaces. A Dormant card or Topic has `~` after its name. */
  pinned: string;
  above: string;
  below: string;
  /** The Sessions in no Topic that run, sorted: a Benched Board Session has no card but stays here. Not checked when left out. */
  running?: string;
}

/** A name that starts with `bwTop` is a Topic, any other `bw…` name a tmux Session. The names keep the script's cards apart from the cards of the earlier groups. */
export const isBoardTopic = (name: string) => name.startsWith('bwTop');

type SnapshotCard = { kind?: string; id?: string; name?: string; sessions?: string[]; topic?: { id?: string; label?: string; state?: string } };

/** The `bw…` cards and Sessions of a `snapshot` item, as a `BoardLayout`, and the id of each by its name. */
export function boardOf(item: unknown): { layout: Required<BoardLayout>; ids: Record<string, string> } {
  const snapshot = item as { pinned?: SnapshotCard[]; unpinned?: { above?: SnapshotCard[]; below?: SnapshotCard[] }; sessions?: { id: string; name: string; topic: string | null }[] };
  const sessions = snapshot.sessions ?? [];
  const ids: Record<string, string> = {};
  const running = sessions.filter((session) => session.topic === null && session.name.startsWith('bw'));
  for (const session of running) ids[session.name] = session.id;
  const nameOf = (card: SnapshotCard): string | null => {
    if (card.kind === 'topic') return card.topic?.label === undefined ? null : card.topic.label + (card.topic.state === 'dormant' ? '~' : '');
    if (card.kind === 'dormant_session') return `${card.name}~`;
    if (card.kind === 'session') return sessions.find((session) => session.id === card.sessions?.[0])?.name ?? null;
    return null;
  };
  const section = (cards: SnapshotCard[] = []) => cards.flatMap((card) => {
    const name = nameOf(card);
    if (name === null || !name.startsWith('bw')) return [];
    ids[name.replace(/~$/, '')] = card.kind === 'topic' ? card.topic!.id! : card.kind === 'session' ? card.sessions![0]! : card.id!;
    return [name];
  }).join(' ');
  return {
    layout: {
      pinned: section(snapshot.pinned),
      above: section(snapshot.unpinned?.above),
      below: section(snapshot.unpinned?.below),
      running: running.map((session) => session.name).sort().join(' '),
    },
    ids,
  };
}

/** The `bw…` card or Session a Board step names, as the app names it on the wire. */
type CardOf = (kept: Kept) => BoardCard;
const idOf = (kept: Kept, name: string): string => {
  const id = kept.ids?.[name];
  if (id === undefined) throw new Error(`no card ${name} on the Board yet`);
  return id;
};
const topicOf = (name: string): CardOf => (kept) => ({ kind: 'topic', id: idOf(kept, name) as TopicId });
const liveCard = (name: string): CardOf => (kept) => ({ kind: 'live-session', session: idOf(kept, name) as never });
const dormantCard = (name: string): CardOf => (kept) => ({ kind: 'dormant-session', id: idOf(kept, name) as never });

/** A write to a card, with the `ok` it must answer. */
function boardWrite(
  name: string,
  card: CardOf,
  command: (kept: Kept) => EnvironmentCommand,
  refusal?: { kind: string; message: string },
  makes?: 'in a Topic' | 'in no Topic',
): ContractStep {
  return {
    name,
    send: (_world, kept) => writeTo(command(kept), cardTarget(card(kept))),
    ...(refusal === undefined ? {} : { fake: (fake: FakeHostServer) => { fake.answer = () => { throw refused(refusal.message, refusal.kind); }; } }),
    expect: refusal === undefined ? (makes === undefined ? boardChanged : sessionMade(makes === 'in a Topic')) : fails('failed', refusal.kind),
  };
}

/** The `ok` of a write to a Topic or a Session card that is no new Session: the Host names what it changed. */
const boardChanged = answers(record({ changed: record({ created: flag, topic_id: optional(text), session: optional(text) }) }));

const action = (a: CardAction, card: BoardCard['kind']) => () => actionCommand(a, card);
const drop = (d: (kept: Kept) => Drop) => (kept: Kept) => dropCommand(d(kept));
const wake = (w: Wake) => () => wakeCommand(w);

/**
 * The Board as the Host pushes it now: a `snapshot` item whose `bw…` cards are
 * in this order. It keeps the id of each card for the writes after it.
 */
function boardIs(name: string, layout: BoardLayout): ContractStep {
  return {
    name: `the Board is ${name}`,
    send: () => ({ subscribe: { snapshot: {} } }),
    fake: (fake) => {
      fake.pushes.snapshot = boardPush(layout);
    },
    expect: pushesFirst(snapshot),
    values: (outcome) => {
      const { layout: got } = boardOf((outcome as { first?: unknown }).first);
      const want = { ...layout, running: layout.running ?? got.running };
      return JSON.stringify(got) === JSON.stringify(want) ? [] : [`outcome.first: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`];
    },
    keep: (outcome, kept) => {
      kept.ids = { ...kept.ids, ...boardOf((outcome as { first?: unknown }).first).ids };
    },
  };
}

const changedOf = (outcome: Outcome) => (outcome as { ok?: { changed?: { topic_id?: string; session?: string } } }).ok?.changed;
const remember = (name: string) => (outcome: Outcome, kept: Kept) => {
  const changed = changedOf(outcome);
  kept.ids = { ...kept.ids, ...(changed?.topic_id === undefined ? {} : { [name]: changed.topic_id }) };
};

/** An Empty Topic, which the Host puts on the Board. */
const newTopic = (name: string): ContractStep => ({
  name: `\`create\` makes ${name}`,
  send: () => write(createCommand(name)),
  expect: answers(record({ changed: record({ created: flag, shown: record({ empty_topic: record({ id: text }) }), topic_id: text }) })),
  keep: remember(name),
});

/** A Session in a Topic, which makes the Topic live. */
const sessionIn = (topic: string, name: string): ContractStep => ({
  name: `\`add_session\` makes ${name} in ${topic}`,
  send: (world, kept) => writeTo(addSessionCommand({ directory: world.folder, worktree: null }, { chosenName: name }), { topic: idOf(kept, topic) as TopicId }),
  expect: sessionMade(true),
});

/** A Session in no Topic, and its card above the Bench line: a Board Session. */
const boardSession = (name: string): ContractStep[] => [
  {
    name: `\`new_session\` makes ${name}`,
    send: (world) => write(newSessionCommand(world.loose, name)),
    expect: sessionMade(false),
    keep: (outcome, kept) => {
      kept.ids = { ...kept.ids, [name]: changedOf(outcome)!.session! };
    },
  },
  boardWrite(`\`unbench_topic\` of the Session ${name} gives it a card`, liveCard(name), action('unbench', 'live-session')),
];

/** Settle or Forget of a Topic with a Session, with the Sessions that `topic_choices` offers for it kept or stopped. */
function closing(close: 'settle' | 'forget', stop: boolean): ContractStep[] {
  const kind = `${close}${stop ? 'Stop' : 'Keep'}`;
  const topic = `bwTop${kind}`;
  const session = `bw${kind}`;
  return [
    newTopic(topic),
    sessionIn(topic, session),
    {
      name: `\`topic_choices\` offers the Session of ${topic} for ${close}`,
      send: (_world, kept) => ({ request: { topic_choices: { action: close, target: { topic: { id: idOf(kept, topic) } } } } }),
      fake: (fake) => {
        fake.answer = () => ({ sessions: [offeredSession({ id: '$1', name: session })] });
      },
      expect: choices,
      keep: (outcome, kept) => {
        kept.choices = (outcome as { ok?: { sessions?: object[] } }).ok?.sessions ?? [];
      },
    },
    {
      name: `\`${close}\` of ${topic}, ${stop ? 'stopping' : 'keeping'} its Session`,
      send: (_world, kept) => write((close === 'settle' ? settleCommand : forgetCommand)(kept.choices ?? [], stop), idOf(kept, topic)),
      expect: topicChanged,
    },
  ];
}

/**
 * The Board writes of the Mac's Sidebar, as the Board and its menus send
 * them: the Host decides each order, and the Listing it pushes next is what
 * the phone draws. Each write is followed by the Board it leaves. It runs
 * last, because it restarts tmux.
 */
export const BOARD_WRITES: ContractGroup = {
  name: 'Board writes',
  steps: [
    newTopic('bwTopA'),
    sessionIn('bwTopA', 'bwsa'),
    boardWrite('`pin` of a Topic card', topicOf('bwTopA'), action('pin', 'topic')),
    ...boardSession('bwplace'),
    ...boardSession('bwpin'),
    ...boardSession('bwguest'),
    boardWrite('`pin` of a Board Session card', liveCard('bwpin'), action('pin', 'live-session')),
    newTopic('bwTopB'),
    boardWrite('`bench_topic` of a Topic card', topicOf('bwTopB'), action('bench', 'topic')),
    ...boardSession('bwextra'),
    boardIs('pinned, above the Bench line and the Bench', { pinned: 'bwTopA bwpin', above: 'bwplace bwguest bwextra', below: 'bwTopB' }),

    // Moves and the placing orders, on live Board Sessions and Topics.
    boardWrite('`move_card` up on a Pinned Board Session card', liveCard('bwpin'), action('move-up', 'live-session')),
    boardIs('the Pinned Board Session first', { pinned: 'bwpin bwTopA', above: 'bwplace bwguest bwextra', below: 'bwTopB' }),
    boardWrite('`move_card` down on a Pinned Board Session card', liveCard('bwpin'), action('move-down', 'live-session')),
    boardIs('the Pinned Board Session last', { pinned: 'bwTopA bwpin', above: 'bwplace bwguest bwextra', below: 'bwTopB' }),
    boardWrite('`move_card` down on the last Pinned card', liveCard('bwpin'), action('move-down', 'live-session'), { kind: 'card_at_end', message: 'The card is already last.' }),
    boardWrite('`move_card` before a card', liveCard('bwextra'), drop((kept) => ({ side: 'before', anchor: { kind: 'live-session', session: idOf(kept, 'bwplace') as never } }))),
    boardIs('the card before its anchor', { pinned: 'bwTopA bwpin', above: 'bwextra bwplace bwguest', below: 'bwTopB' }),
    boardWrite('`move_card` after a card', liveCard('bwextra'), drop((kept) => ({ side: 'after', anchor: { kind: 'live-session', session: idOf(kept, 'bwguest') as never } }))),
    boardIs('the card after its anchor', { pinned: 'bwTopA bwpin', above: 'bwplace bwguest bwextra', below: 'bwTopB' }),
    boardWrite('`move_card` before a Pinned Topic card', liveCard('bwpin'), drop((kept) => ({ side: 'before', anchor: { kind: 'topic', id: idOf(kept, 'bwTopA') as TopicId } }))),
    boardIs('the Pinned card before the Topic', { pinned: 'bwpin bwTopA', above: 'bwplace bwguest bwextra', below: 'bwTopB' }),
    boardWrite('`unpin` of a Board Session card', liveCard('bwpin'), action('unpin', 'live-session')),
    boardIs('the unpinned card last above the Bench line', { pinned: 'bwTopA', above: 'bwplace bwguest bwextra bwpin', below: 'bwTopB' }),
    boardWrite('`pin` of a Board Session card above the Bench line', liveCard('bwguest'), action('pin', 'live-session')),
    boardIs('the Pinned card last among the Pinned', { pinned: 'bwTopA bwguest', above: 'bwplace bwextra bwpin', below: 'bwTopB' }),
    boardWrite('`unpin` of a Topic card', topicOf('bwTopA'), action('unpin', 'topic')),
    boardIs('the unpinned Topic last above the Bench line', { pinned: 'bwguest', above: 'bwplace bwextra bwpin bwTopA', below: 'bwTopB' }),
    boardWrite('`bench_topic` of a Board Session card', liveCard('bwpin'), action('bench', 'live-session')),
    boardIs('the Benched Board Session has no card, and its Session runs', { pinned: 'bwguest', above: 'bwplace bwextra bwTopA', below: 'bwTopB', running: 'bwextra bwguest bwpin bwplace' }),
    boardWrite('`unbench_topic` of a Board Session card', liveCard('bwpin'), action('unbench', 'live-session')),
    boardIs('the Unbenched Board Session last above the Bench line', { pinned: 'bwguest', above: 'bwplace bwextra bwTopA bwpin', below: 'bwTopB' }),
    boardWrite('`unbench_topic` of a Topic card', topicOf('bwTopB'), action('unbench', 'topic')),
    boardIs('the Unbenched Topic last above the Bench line', { pinned: 'bwguest', above: 'bwplace bwextra bwTopA bwpin bwTopB', below: '' }),
    boardWrite('`bench_topic` of a Topic card on the Board', topicOf('bwTopB'), action('bench', 'topic')),
    boardIs('the Benched Topic below the Bench line', { pinned: 'bwguest', above: 'bwplace bwextra bwTopA bwpin', below: 'bwTopB' }),
    boardWrite('`move_card` of a Board Session card after a Benched Topic, across the Bench line', liveCard('bwplace'), drop((kept) => ({ side: 'after', anchor: { kind: 'topic', id: idOf(kept, 'bwTopB') as TopicId } }))),
    boardIs('the Board Session off the Board, which runs on the Bench', { pinned: 'bwguest', above: 'bwextra bwTopA bwpin', below: 'bwTopB' }),
    boardWrite('`move_card` of a Benched Topic before a card above the Bench line', topicOf('bwTopB'), drop((kept) => ({ side: 'before', anchor: { kind: 'live-session', session: idOf(kept, 'bwextra') as never } }))),
    boardIs('the Topic above the Bench line before the card', { pinned: 'bwguest', above: 'bwTopB bwextra bwTopA bwpin', below: '' }),

    // Settle and Forget close a Topic, with its Sessions kept or stopped.
    ...closing('settle', false),
    ...closing('settle', true),
    ...closing('forget', false),
    ...closing('forget', true),
    newTopic('bwTopC'),
    sessionIn('bwTopC', 'bwsc'),
    ...boardSession('bwfresh'),
    boardIs('the closed Topics gone, the kept Sessions running', { pinned: 'bwguest', above: 'bwTopB bwextra bwTopA bwpin bwTopC bwfresh', below: '', running: 'bwextra bwforgetKeep bwfresh bwguest bwpin bwplace bwsettleKeep' }),

    // A restart of tmux leaves every Board Session Dormant.
    { name: 'a restart of tmux', send: () => ({ restartHost: true }), expect: answers(record({})) },
    boardIs('every card Dormant', { pinned: 'bwguest~', above: 'bwTopB bwextra~ bwTopA~ bwpin~ bwTopC~ bwfresh~', below: '', running: '' }),

    // The writes on Dormant cards.
    boardWrite('`move_card` before a Dormant card, on a Dormant Board Session card', dormantCard('bwpin'), drop((kept) => ({ side: 'before', anchor: { kind: 'dormant-session', id: idOf(kept, 'bwextra') as never } }))),
    boardIs('the Dormant card before its anchor', { pinned: 'bwguest~', above: 'bwTopB bwpin~ bwextra~ bwTopA~ bwTopC~ bwfresh~', below: '', running: '' }),
    boardWrite('`move_card` after a Topic card, on a Dormant Board Session card', dormantCard('bwextra'), drop((kept) => ({ side: 'after', anchor: { kind: 'topic', id: idOf(kept, 'bwTopA') as TopicId } }))),
    boardIs('the Dormant card after the Topic', { pinned: 'bwguest~', above: 'bwTopB bwpin~ bwTopA~ bwextra~ bwTopC~ bwfresh~', below: '', running: '' }),
    boardWrite('`move_card` up on a Dormant Topic card', topicOf('bwTopA'), action('move-up', 'topic')),
    boardIs('the Dormant Topic up', { pinned: 'bwguest~', above: 'bwTopB bwTopA~ bwpin~ bwextra~ bwTopC~ bwfresh~', below: '', running: '' }),
    boardWrite('`pin` of a Dormant Board Session card', dormantCard('bwextra'), action('pin', 'dormant-session')),
    boardIs('the Pinned Dormant card last among the Pinned', { pinned: 'bwguest~ bwextra~', above: 'bwTopB bwTopA~ bwpin~ bwTopC~ bwfresh~', below: '', running: '' }),
    boardWrite('`unpin` of a Dormant Board Session card', dormantCard('bwextra'), action('unpin', 'dormant-session')),
    boardIs('the unpinned Dormant card last above the Bench line', { pinned: 'bwguest~', above: 'bwTopB bwTopA~ bwpin~ bwTopC~ bwfresh~ bwextra~', below: '', running: '' }),
    boardWrite('`bench_topic` of a Dormant Board Session card', dormantCard('bwextra'), action('bench', 'dormant-session')),
    boardIs('the Benched Dormant card has no card and makes no Session', { pinned: 'bwguest~', above: 'bwTopB bwTopA~ bwpin~ bwTopC~ bwfresh~', below: '', running: '' }),
    boardWrite('`bench_topic` of a Topic card above the Bench line', topicOf('bwTopB'), action('bench', 'topic')),
    boardWrite('`move_card` of a Dormant card after a Benched Topic, across the Bench line', dormantCard('bwfresh'), drop((kept) => ({ side: 'after', anchor: { kind: 'topic', id: idOf(kept, 'bwTopB') as TopicId } }))),
    boardIs('the Dormant card off the Board', { pinned: 'bwguest~', above: 'bwTopA~ bwpin~ bwTopC~', below: 'bwTopB', running: '' }),
    boardWrite('`unbench_topic` of the Benched Topic', topicOf('bwTopB'), action('unbench', 'topic')),
    boardIs('the Topic last above the Bench line', { pinned: 'bwguest~', above: 'bwTopA~ bwpin~ bwTopC~ bwTopB', below: '', running: '' }),

    // A wake of a Dormant card makes its Session again.
    boardWrite('`reopen` of a Dormant Board Session card', dormantCard('bwguest'), wake('reopen'), undefined, 'in no Topic'),
    boardIs('the woken Board Session live', { pinned: 'bwguest', above: 'bwTopA~ bwpin~ bwTopC~ bwTopB', below: '', running: 'bwguest' }),
    boardWrite('`start_fresh` of a Dormant Board Session card', dormantCard('bwpin'), wake('start-fresh'), undefined, 'in no Topic'),
    boardIs('the Session of a fresh start live', { pinned: 'bwguest', above: 'bwTopA~ bwpin bwTopC~ bwTopB', below: '', running: 'bwguest bwpin' }),
    boardWrite('`reopen` of a Dormant Topic card', topicOf('bwTopC'), wake('reopen'), undefined, 'in a Topic'),
    boardWrite('`start_fresh` of a Dormant Topic card', topicOf('bwTopA'), wake('start-fresh'), undefined, 'in a Topic'),
    boardIs('the woken Topics live', { pinned: 'bwguest', above: 'bwTopA bwpin bwTopC bwTopB', below: '', running: 'bwguest bwpin' }),
  ],
};

/** Every group, in the order a run sends them: the later groups use the Topic of Host Writes, and the Board writes restart tmux. */
export const CONTRACT: ContractGroup[] = [HELLO, HOST_WRITES, GO_TO, BROWSER_TABS, UPLOADS, BOARD_WRITES];
