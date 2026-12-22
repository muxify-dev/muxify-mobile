import { systemClock, type Clock } from '@/lib/clock';
import type { Host } from '@/storage/records';
import { describeConnectionFailure } from '@/tmux/disconnect-reason';
import type { RequestId } from '@/topics/request';

import { HostProblem } from './failures';
import type { HostServer, HostServerState } from './host-server';
import { cancelOnAbort, HostServerError, type HostServerCall } from './host-server-channel';

/**
 * The Host door: every Host Call, one request from the phone to the Host
 * Server, goes through this module, and no other code outside `src/ssh/` may
 * call a Host Server (an ESLint rule fails it). A screen gets the door, never
 * a `HostServer`.
 *
 * Every read and write has a Deadline (`DEADLINE_MS`), and ends as a
 * `HostCallEnd`: answered, failed, or, for a write only, in doubt.
 */

/** How long a Host Call waits for its answer. A tmux verb's is the verb Lane's (`src/outbox/verb-lane.ts`). */
export const DEADLINE_MS = { read: 10_000, write: 20_000, verb: 20_000 } as const;

/**
 * How a Host Call ended. A read past its Deadline `failed`: nothing it asked
 * changed. A write past it is `in-doubt`, never failed, because the Host may
 * have it; `late` then ends with what the same send ends with, so a late
 * answer still applies (R2).
 */
export type HostCallEnd<A> =
  | { readonly kind: 'answered'; readonly answer: A }
  /** Nothing reached the Host, or it refused. `cause` is what was thrown, and `hostProblem` that the Host could not be used at all. */
  | { readonly kind: 'failed'; readonly reason: string; readonly hostProblem: boolean; readonly cause: unknown }
  | { readonly kind: 'in-doubt'; readonly reason: string; readonly late: Promise<Exclude<HostCallEnd<A>, { kind: 'in-doubt' }>> };

/** The end of a read. It has no `in-doubt`: a read changes nothing. */
export type ReadEnd<A> = Exclude<HostCallEnd<A>, { kind: 'in-doubt' }>;

/** A Host Call that passed its Deadline. */
export class HostCallDeadline extends Error {
  constructor(kind: 'read' | 'write') {
    super(`The Host did not answer in ${DEADLINE_MS[kind] / 1000} s.`);
    this.name = 'HostCallDeadline';
  }
}

/**
 * What a Host Call is for. A read only asks. A write is a Host Write with a
 * Request id, which the Outbox's write Lane sends again when its channel ends
 * (ADR 0021). A change alters the Host and has no Request id: Say, an upload
 * chunk, a visit, `mark_read`.
 */
export type HostCallKind = 'read' | 'write' | 'change';

/** One Host Call before it goes out: its kind, and the request as the Host Server takes it. */
interface HostCall {
  kind: HostCallKind;
  payload: object;
}

/**
 * The channel of a Host Write ended before its `end`, so the Host may have
 * applied it. `cause` is what the Host Server threw. The write Lane of the
 * Outbox answers with a second send of the same Request id (ADR 0021).
 */
export class WriteChannelEnded extends Error {
  constructor(readonly cause: unknown) {
    super('The Host Server ended before it answered a write.');
    this.name = 'WriteChannelEnded';
  }
}

/** A request that waits for its `end`, and that can be cancelled on the Host Server. */
export type HostCallInFlight = HostServerCall<unknown>;

/**
 * A Host Write as the Host Server takes it: `{ "<case>": { …, request } }`.
 * The Request id makes the second send of the same write safe.
 */
export type WriteRequest = { readonly [wire: string]: { readonly request: RequestId; readonly [field: string]: unknown } };

/**
 * A Say as the Outbox's say Lane sends it. The Host door puts `request` on the
 * wire only when the Host Server has `say-request` (desktop ADR 0145): with
 * that, the Host answers a second send of the id with the first answer, so the
 * Agent hears the text once. An older Host Server takes the Say with no id.
 */
export interface SayRequest {
  readonly conversation: string;
  readonly text: string;
  readonly request: RequestId;
}

/** The part of the Host Connections that the door uses: the Host Server of a Host, on a Connection that works. */
export type ServerConnections = { onServer<T>(host: Host, work: (server: HostServer) => Promise<T>): Promise<T> };

/**
 * The calls of one live Host Server, which `HostDoor.on` hands to its work.
 * It has no `request`, so the work cannot bypass the kinds of the door.
 */
export interface HostCalls {
  read<A>(payload: object, parse: (json: unknown) => A, signal?: AbortSignal): Promise<ReadEnd<A>>;
  /** The first item of a subscription, which holds the whole state; then the subscription ends. */
  firstPush<A>(payload: object, parse: (json: unknown) => A, signal?: AbortSignal): Promise<ReadEnd<A>>;
  /** A change with no Request id. The call can be cancelled, which an upload does with its waiting chunks. */
  change(payload: object, signal?: AbortSignal): HostCallInFlight;
  state(): HostServerState;
  onState(listener: (state: HostServerState) => void): () => void;
}

export interface HostDoor {
  /** Ends in 10 s at the latest, the connect included. A newer ask cancels the request on the Host through `signal`. */
  read<A>(host: Host, payload: object, parse: (json: unknown) => A, signal?: AbortSignal): Promise<ReadEnd<A>>;
  firstPush<A>(host: Host, payload: object, parse: (json: unknown) => A, signal?: AbortSignal): Promise<ReadEnd<A>>;
  /**
   * One send of one Host Write. It sends once and ends in 20 s at the latest:
   * a channel that ended before the `end` is a `failed` end whose cause is a
   * `WriteChannelEnded`, and a send with no answer in 20 s is `in-doubt`.
   * A deadline that passes before the send left the phone is `failed`, and
   * the send never goes. Only the Outbox calls it (a lint rule): its write
   * Lane sends the same request again, with the same Request id, and decides
   * what a second end means (ADR 0021). `sending` hears the moment the send
   * leaves the phone.
   */
  write(host: Host, payload: WriteRequest, sending?: () => void): Promise<HostCallEnd<unknown>>;
  /**
   * One send of one Say, with the same rules as `write`: it sends once, ends in
   * 20 s at the latest, and only the Outbox's say Lane calls it (a lint rule).
   * On a Host Server that has `say-request` the Say carries its Request id, and
   * a channel that ended before the `end` is a `WriteChannelEnded`. On an older
   * Host Server nothing makes a second send safe, so a channel that ended after
   * the Say left is `in-doubt`, and the Lane never sends it again.
   */
  say(host: Host, say: SayRequest, sending?: () => void): Promise<HostCallEnd<unknown>>;
  change(host: Host, payload: object, signal?: AbortSignal): Promise<unknown>;
  /** Several calls on one Host Server, with one acquire of its Connection. */
  on<T>(host: Host, work: (calls: HostCalls) => Promise<T>): Promise<T>;
}

/** The door over a Host's Host Server, as `connections` gives it. */
export function hostDoor(connections: ServerConnections, clock: Clock = systemClock): HostDoor {
  const on = <T>(host: Host, work: (calls: HostCalls) => Promise<T>) =>
    connections.onServer(host, (server) => work(callsOn(server, clock)));
  return {
    read: (host, payload, parse, signal) =>
      readEnd(clock, signal, (stop) => connections.onServer(host, (server) => readOn(server, payload, parse, stop))),
    firstPush: (host, payload, parse, signal) =>
      readEnd(clock, signal, (stop) =>
        connections.onServer(host, async (server) => parse(await firstPush(server, payload, stop))),
      ),
    change: (host, payload, signal) => on(host, (calls) => calls.change(payload, signal)),
    on,
    write: (host, payload, sending = () => {}) => writeEnd(clock, connections, host, async () => ({ payload, resendable: true }), sending),
    say: (host, say, sending = () => {}) => writeEnd(clock, connections, host, (server) => sayShape(server, say), sending),
  };
}

/**
 * The calls of a Host Server that a Connection already holds, for what is
 * tied to that one Connection: Say, an upload, the reads of a Chat View's
 * Entries, and `mark_read`. Only code in `src/ssh/` and the screens' hooks
 * get such a server.
 */
export function callsOn(server: HostServer, clock: Clock = systemClock): HostCalls {
  return {
    read: (payload, parse, signal) => readEnd(clock, signal, (stop) => readOn(server, payload, parse, stop)),
    firstPush: (payload, parse, signal) => readEnd(clock, signal, async (stop) => parse(await firstPush(server, payload, stop))),
    change: (payload, signal) => send(server, { kind: 'change', payload }, signal),
    state: () => server.state(),
    onState: (listener) => server.onState(listener),
  };
}

function send(server: HostServer, call: HostCall, signal?: AbortSignal): HostCallInFlight {
  const sent = server.request(call.payload);
  return signal ? cancelOnAbort(sent, signal) : sent;
}

type Settled<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: unknown };

const settle = <A>(work: Promise<A>): Promise<Settled<A>> =>
  work.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));

/** A read that ended failed, from what failed it. For a reader that has no Host Call to make, such as a Host that is no longer saved. */
export const readFailed = (error: unknown): Extract<HostCallEnd<never>, { kind: 'failed' }> => ({
  kind: 'failed',
  reason: describeConnectionFailure(error),
  hostProblem: error instanceof HostProblem,
  cause: error,
});

const endOf = <A>(settled: Settled<A>): ReadEnd<A> =>
  settled.ok ? { kind: 'answered', answer: settled.value } : readFailed(settled.error);

const DEADLINE = Symbol('deadline');

/** What `work` settles with, or `DEADLINE` when `ms` pass first. */
async function within<A>(clock: Clock, ms: number, work: Promise<Settled<A>>): Promise<Settled<A> | typeof DEADLINE> {
  let timer: unknown = null;
  const passed = new Promise<typeof DEADLINE>((resolve) => {
    timer = clock.after(ms, () => resolve(DEADLINE));
  });
  const first = await Promise.race([work, passed]);
  clock.cancel(timer);
  return first;
}

/**
 * A read that ends in `DEADLINE_MS.read`. `begin` gets a signal that aborts
 * when the caller's does or the Deadline passes, so the request is cancelled
 * on the Host, and a read still waiting for its Connection never sends.
 */
async function readEnd<A>(
  clock: Clock,
  signal: AbortSignal | undefined,
  begin: (stop: AbortSignal) => Promise<A>,
): Promise<ReadEnd<A>> {
  const stop = new AbortController();
  const follow = () => stop.abort();
  if (signal?.aborted) follow();
  else signal?.addEventListener('abort', follow, { once: true });
  try {
    const first = await within(clock, DEADLINE_MS.read, settle(begin(stop.signal)));
    if (first !== DEADLINE) return endOf(first);
    stop.abort();
    return readFailed(new HostCallDeadline('read'));
  } finally {
    signal?.removeEventListener('abort', follow);
  }
}

async function readOn<A>(server: HostServer, payload: object, parse: (json: unknown) => A, stop: AbortSignal): Promise<A> {
  if (stop.aborted) throw new HostServerError('cancelled', 'The read was cancelled.');
  return parse(await send(server, { kind: 'read', payload }, stop));
}

/** What one send carries, as the Host Server takes it, and whether a second send of it is safe. */
interface Shaped {
  readonly payload: object;
  readonly resendable: boolean;
}

/** The Say as the Host Server's capabilities allow: with its Request id, or without it and never sent again. */
async function sayShape(server: HostServer, say: SayRequest): Promise<Shaped> {
  const state = await settledState(server);
  if (state.kind === 'live' && state.sayRequest) return { payload: { say }, resendable: true };
  const { request: _request, ...plain } = say;
  return { payload: { say: plain }, resendable: false };
}

/** The Host Server's state once its `hello` is in, or it has none to give. */
function settledState(server: HostServer): Promise<HostServerState> {
  const now = server.state();
  if (now.kind !== 'starting' && now.kind !== 'installing') return Promise.resolve(now);
  return new Promise((resolve) => {
    const stop = server.onState((next) => {
      if (next.kind === 'starting' || next.kind === 'installing') return;
      stop();
      resolve(next);
    });
  });
}

/** One write or Say, as the Host door ends it. */
async function writeEnd(
  clock: Clock,
  connections: ServerConnections,
  host: Host,
  shape: (server: HostServer) => Promise<Shaped>,
  sending: () => void,
): Promise<HostCallEnd<unknown>> {
  let left = false;
  let abandoned = false;
  let resendable = true;
  const work = settle(
    connections.onServer(host, async (server) => {
      const shaped = await shape(server);
      // The Deadline passed while the Connection opened: nothing went to the Host, and nothing will.
      if (abandoned) throw new HostCallDeadline('write');
      left = true;
      resendable = shaped.resendable;
      sending();
      return channelEnd(send(server, { kind: 'write', payload: shaped.payload }), shaped.resendable);
    }),
  );
  const first = await within(clock, DEADLINE_MS.write, work);
  if (first !== DEADLINE) {
    // A send that cannot be repeated and lost its channel may have reached the Host: it is not a failure.
    if (!first.ok && left && !resendable && first.error instanceof HostServerError && first.error.code === 'unavailable') {
      return { kind: 'in-doubt', reason: NO_ANSWER, late: Promise.resolve(readFailed(first.error)) };
    }
    return endOf(first);
  }
  if (!left) {
    abandoned = true;
    return readFailed(new HostCallDeadline('write'));
  }
  return { kind: 'in-doubt', reason: new HostCallDeadline('write').message, late: work.then(endOf) };
}

const NO_ANSWER = 'The Host Server ended before it answered, and the Host may have it.';

/** The `ok` of a request. For a send that can be repeated, a channel that ended before the `end` is a `WriteChannelEnded`; any other end is thrown. */
async function channelEnd(call: HostServerCall<unknown>, resendable: boolean): Promise<unknown> {
  try {
    return await call;
  } catch (error) {
    if (resendable && error instanceof HostServerError && error.code === 'unavailable') throw new WriteChannelEnded(error);
    throw error;
  }
}

function firstPush(server: HostServer, payload: object, signal: AbortSignal): Promise<unknown> {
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
    else cancelOnAbort(call, signal);
    call.then(
      () => reject(new Error('The Host Server ended the subscription before its first item.')),
      (error: unknown) => reject(error),
    );
  });
}
