import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import type { Host } from '@/storage/records';
import { WriteOutcomeUnknown, type RequestId } from '@/topics/request';

import type { HostServer, HostServerState } from './host-server';
import { cancelOnAbort, HostServerError, type HostServerCall } from './host-server-channel';

/**
 * The Host door: every Host Call, one request from the phone to the Host
 * Server, goes through this module, and no other code outside `src/ssh/` may
 * call a Host Server (an ESLint rule fails it). A screen gets the door, never
 * a `HostServer`.
 *
 * The door throws what the Host Server throws: `HostServerError`,
 * `WriteOutcomeUnknown`, and the failure of the Connection that did not open.
 */

/**
 * What a Host Call is for. A read only asks. A write is a Host Write with a
 * Request id, which the door sends again when its channel ends (ADR 0021). A
 * change alters the Host and has no Request id: Say, an upload chunk, a visit,
 * `mark_read`.
 */
export type HostCallKind = 'read' | 'write' | 'change';

/** One Host Call before it goes out: its kind, and the request as the Host Server takes it. */
interface HostCall {
  kind: HostCallKind;
  payload: object;
}

/** A request that waits for its `end`, and that can be cancelled on the Host Server. */
export type HostCallInFlight = HostServerCall<unknown>;

/**
 * A Host Write as the Host Server takes it: `{ "<case>": { …, request } }`.
 * The Request id makes the second send of the same write safe.
 */
export type WriteRequest = { readonly [wire: string]: { readonly request: RequestId; readonly [field: string]: unknown } };

/** The part of the Host Connections that the door uses: the Host Server of a Host, on a Connection that works. */
export type ServerConnections = { onServer<T>(host: Host, work: (server: HostServer) => Promise<T>): Promise<T> };

/**
 * The calls of one live Host Server, which `HostDoor.on` hands to its work.
 * It has no `request`, so the work cannot bypass the kinds of the door.
 */
export interface HostCalls {
  read(payload: object, signal?: AbortSignal): Promise<unknown>;
  /** The first item of a subscription, which holds the whole state; then the subscription ends. */
  firstPush(payload: object, signal?: AbortSignal): Promise<unknown>;
  /** A change with no Request id. The call can be cancelled, which an upload does with its waiting chunks. */
  change(payload: object, signal?: AbortSignal): HostCallInFlight;
  state(): HostServerState;
  onState(listener: (state: HostServerState) => void): () => void;
}

export interface HostDoor {
  read(host: Host, payload: object, signal?: AbortSignal): Promise<unknown>;
  firstPush(host: Host, payload: object, signal?: AbortSignal): Promise<unknown>;
  /**
   * One Host Write, and its `ok`. When the channel ends before the `end`, the
   * same request, with the same Request id, goes one more time to the next
   * Host Server of the Host, which answers it with the end of the first. With
   * no answer to that either, it throws `WriteOutcomeUnknown`. Any other end
   * is thrown as it is (ADR 0021). `sending` hears the moment the first send
   * leaves the phone.
   */
  write(host: Host, payload: WriteRequest, sending?: () => void): Promise<unknown>;
  change(host: Host, payload: object, signal?: AbortSignal): Promise<unknown>;
  /** Several calls on one Host Server, with one acquire of its Connection. */
  on<T>(host: Host, work: (calls: HostCalls) => Promise<T>): Promise<T>;
}

const say = speakingAs(deviceLog(), 'topic');

/** The door over a Host's Host Server, as `connections` gives it. */
export function hostDoor(connections: ServerConnections): HostDoor {
  const on = <T>(host: Host, work: (calls: HostCalls) => Promise<T>) =>
    connections.onServer(host, (server) => work(callsOn(server)));
  return {
    read: (host, payload, signal) => on(host, (calls) => calls.read(payload, signal)),
    firstPush: (host, payload, signal) => on(host, (calls) => calls.firstPush(payload, signal)),
    change: (host, payload, signal) => on(host, (calls) => calls.change(payload, signal)),
    on,
    write: (host, payload, sending = () => {}) => sendWithResend(connections, host, { kind: 'write', payload }, sending),
  };
}

/**
 * The calls of a Host Server that a Connection already holds, for what is
 * tied to that one Connection: Say, an upload, the reads of a Chat View's
 * Entries, and `mark_read`. Only code in `src/ssh/` and the screens' hooks
 * get such a server.
 */
export function callsOn(server: HostServer): HostCalls {
  return {
    read: (payload, signal) => send(server, { kind: 'read', payload }, signal),
    firstPush: (payload, signal) => firstPush(server, payload, signal),
    change: (payload, signal) => send(server, { kind: 'change', payload }, signal),
    state: () => server.state(),
    onState: (listener) => server.onState(listener),
  };
}

function send(server: HostServer, call: HostCall, signal?: AbortSignal): HostCallInFlight {
  const sent = server.request(call.payload);
  return signal ? cancelOnAbort(sent, signal) : sent;
}

async function sendWithResend(connections: ServerConnections, host: Host, call: HostCall, sending: () => void): Promise<unknown> {
  const first = await connections.onServer(host, (server) => {
    sending();
    return answerOf(send(server, call));
  });
  if ('value' in first) return first.value;
  say(`${host.displayName}: the Host Server ended before it answered a write; sending the same Request to the next one`);
  let second: Awaited<ReturnType<typeof answerOf>>;
  try {
    second = await connections.onServer(host, (server) => answerOf(send(server, call)));
  } catch (error) {
    throw new WriteOutcomeUnknown(true, error);
  }
  if ('value' in second) return second.value;
  throw new WriteOutcomeUnknown(true, new Error('The Host Server ended before it answered.'));
}

/** The `ok` of a request, or `lost` when its channel ended before the `end`. Any other end is thrown. */
async function answerOf(call: HostServerCall<unknown>): Promise<{ value: unknown } | { lost: true }> {
  try {
    return { value: await call };
  } catch (error) {
    if (error instanceof HostServerError && error.code === 'unavailable') return { lost: true };
    throw error;
  }
}

function firstPush(server: HostServer, payload: object, signal?: AbortSignal): Promise<unknown> {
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
    else if (signal) cancelOnAbort(call, signal);
    call.then(
      () => reject(new Error('The Host Server ended the subscription before its first item.')),
      (error: unknown) => reject(error),
    );
  });
}
