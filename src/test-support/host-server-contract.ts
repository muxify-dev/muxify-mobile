import { HostServerError, type HostServer } from '@/ssh/host-server';
import { PROTOCOLS, type HostServerCall } from '@/ssh/host-server-channel';

import { snapshotPush, type fakeHostServer } from './fake-host-server';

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
 * names, so a key that only one side sends fails.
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
  /** A Tag that the Config defines. */
  tag: string;
  /** A Window whose Browser has stored Tabs, a Window with none, and a Window that is gone. */
  tabsWindow: string;
  plainWindow: string;
  goneWindow: string;
}

/** What a step keeps of its outcome for the steps after it. */
export interface Kept {
  /** The Topic that the Host Writes made. */
  topic?: string;
  /** The Request id of that `create`. */
  request?: string;
  /** What `topic_choices` offered for Settle. */
  choices?: object[];
}

export type FakeHostServer = ReturnType<typeof fakeHostServer>;

/** What the phone sends in a step. */
export type Message = { request: object } | { subscribe: object } | { state: true };

export interface ContractStep {
  /** What the step proves, as the failure names it. */
  name: string;
  send(world: ContractWorld, kept: Kept): Message;
  /**
   * Sets the fake up for this step, the way a Jest test does: with the
   * builders that the tests use. A step without it checks what the fake does
   * when a test sets nothing.
   */
  fake?(fake: FakeHostServer, world: ContractWorld, kept: Kept): void;
  expect: Shape;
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
    if ('request' in message) return { ok: await server.request(message.request) };
    return { first: await firstItem(server, message.subscribe) };
  } catch (error) {
    if (!(error instanceof HostServerError)) throw error;
    return { error: { code: error.code, message: error.message, ...(error.topic_failure === undefined ? {} : { topic_failure: error.topic_failure }) } };
  }
}

/**
 * Runs the steps of `group` in order on `server`, and returns every problem,
 * each named `<group> / <step>`. `setUp` hears each step before it is sent:
 * the fake's side sets the fake up there.
 */
export async function runContract(
  server: HostServer,
  group: ContractGroup,
  world: ContractWorld,
  kept: Kept,
  setUp: (step: ContractStep) => void = () => {},
): Promise<string[]> {
  const problems: string[] = [];
  for (const step of group.steps) {
    setUp(step);
    const outcome = await outcomeOf(server, step.send(world, kept));
    problems.push(...step.expect(outcome, 'outcome').map((problem) => `${group.name} / ${step.name}: ${problem}`));
    step.keep?.(outcome, kept);
  }
  return problems;
}

// The frames.

/** A Browser Tab in a Window of a push. */
const shownTab = record({ active: flag, title: text, url: text });
const window = { active: flag, browser_tabs: listOf(shownTab), id: text, index: count, mark: nullable(unchecked), name: text };
const topicCard = record({
  kind: exactly('topic'),
  mark: nullable(unchecked),
  sessions: listOf(text),
  topic: record({ id: text, label: text, note: nullable(text), state: text, tags: listOf(text) }),
});

const snapshot = record({
  no_topic: listOf(text),
  pinned: listOf(topicCard),
  sessions: listOf(record({ activity: count, id: text, mark: nullable(unchecked), name: text, topic: nullable(text), windows: listOf(record(window)) })),
  sidebar: record({ sessions: flag, topics: flag }),
  tags: listOf(record({ color: record({ dark: text, light: text }), name: text })),
  unpinned: record({ kind: exactly('bench_line'), above: listOf(topicCard), below: listOf(topicCard) }),
});

/** `hello`, `ping`, the first `snapshot`, and what the server does with a message it does not know. */
export const HELLO: ContractGroup = {
  name: 'hello',
  steps: [
    {
      name: 'the link is live on the newest protocol, with Go to and the conversation',
      send: () => ({ state: true }),
      expect: record({
        state: record({ kind: exactly('live'), build: text, protocol: exactly(PROTOCOLS.highest), goTo: exactly(true), conversation: exactly(true) }),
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
