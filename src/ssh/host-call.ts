import type { Host } from '@/storage/records';
import type { RequestId } from '@/topics/request';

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
   * One send of one Host Write, and its `ok`. It sends once and throws every
   * end that is not an `ok` as it is, a channel that ended before the `end`
   * included. Only the Outbox calls it (a lint rule): its write Lane sends the
   * same request again, with the same Request id, and decides what a second
   * end means (ADR 0021). `sending` hears the moment the send leaves the phone.
   */
  write(host: Host, payload: WriteRequest, sending?: () => void): Promise<unknown>;
  change(host: Host, payload: object, signal?: AbortSignal): Promise<unknown>;
  /** Several calls on one Host Server, with one acquire of its Connection. */
  on<T>(host: Host, work: (calls: HostCalls) => Promise<T>): Promise<T>;
}

/** The door over a Host's Host Server, as `connections` gives it. */
export function hostDoor(connections: ServerConnections): HostDoor {
  const on = <T>(host: Host, work: (calls: HostCalls) => Promise<T>) =>
    connections.onServer(host, (server) => work(callsOn(server)));
  return {
    read: (host, payload, signal) => on(host, (calls) => calls.read(payload, signal)),
    firstPush: (host, payload, signal) => on(host, (calls) => calls.firstPush(payload, signal)),
    change: (host, payload, signal) => on(host, (calls) => calls.change(payload, signal)),
    on,
    write: (host, payload, sending = () => {}) =>
      connections.onServer(host, (server) => {
        sending();
        return channelEnd(send(server, { kind: 'write', payload }));
      }),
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

/** The `ok` of a request. A channel that ended before the `end` is a `WriteChannelEnded`; any other end is thrown. */
async function channelEnd(call: HostServerCall<unknown>): Promise<unknown> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof HostServerError && error.code === 'unavailable') throw new WriteChannelEnded(error);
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
