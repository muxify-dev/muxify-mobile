import type { Clock } from '@/lib/clock';
import type { Host } from '@/storage/records';
import type { RequestId } from '@/topics/request';

import { DEADLINE_MS, hostDoor, WriteChannelEnded, type SayRequest, type ServerConnections, type WriteRequest } from './host-call';
import { HostProblem } from './failures';
import type { HostServer, HostServerState } from './host-server';
import { HostServerError, type HostServerCall } from './host-server-channel';

const HOST = { id: 'h1', displayName: 'Home' } as Host;
const WRITE: WriteRequest = { rename: { request: 'r1' as RequestId, name: 'api' } };
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** A clock that the test moves, so a Deadline of 10 s or 20 s is a call. */
function fakeClock(): Clock & { advance(ms: number): void } {
  let now = 0;
  const timers = new Map<number, { at: number; fire: () => void }>();
  let nextId = 1;
  return {
    now: () => now,
    after: (ms, fire) => {
      timers.set(nextId, { at: now + ms, fire });
      return nextId++;
    },
    cancel: (timer) => { timers.delete(timer as number); },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.fire();
        }
      }
    },
  };
}

/** A Host Server whose requests the test answers by hand, and that records which were cancelled. */
function silentServer(initial: HostServerState = { kind: 'live', build: 'muxify test', protocol: 2, conversation: true, sayRequest: true }) {
  let state = initial;
  const listeners = new Set<(state: HostServerState) => void>();
  const requests: { payload: object; ok: (value: unknown) => void; fail: (error: unknown) => void; cancelled: boolean }[] = [];
  const server = {
    request(payload: object) {
      let ok!: (value: unknown) => void;
      let fail!: (error: unknown) => void;
      const call = new Promise<unknown>((resolve, reject) => { ok = resolve; fail = reject; }) as HostServerCall<unknown>;
      const entry = { payload, ok, fail, cancelled: false };
      call.cancel = () => { entry.cancelled = true; };
      requests.push(entry);
      return call;
    },
    subscribe: () => { throw new Error('not used'); },
    state: () => state,
    onState: (listener: (state: HostServerState) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  } as unknown as HostServer;
  const become = (next: HostServerState) => { state = next; for (const listener of [...listeners]) listener(next); };
  return { server, requests, become };
}

const door = (server: HostServer, clock: Clock, connect: () => Promise<void> = async () => {}) => {
  const connections: ServerConnections = { onServer: async (_host, work) => { await connect(); return work(server); } };
  return hostDoor(connections, clock);
};

describe('the Deadlines of the Host door', () => {
  it('has 10 s for a read, and 20 s for a write and a verb', () => {
    expect(DEADLINE_MS).toEqual({ read: 10_000, write: 20_000, verb: 20_000 });
  });

  describe('a read', () => {
    it('ends answered, parsed, when the Host answers in time', async () => {
      const { server, requests } = silentServer();
      const end = door(server, fakeClock()).read(HOST, { browser_tabs: {} }, (json) => `parsed ${String(json)}`);
      await turn();
      requests[0]!.ok('tabs');
      await expect(end).resolves.toEqual({ kind: 'answered', answer: 'parsed tabs' });
    });

    it('fails at 10 s, with its reason, and cancels the request on the Host', async () => {
      const clock = fakeClock();
      const { server, requests } = silentServer();
      const end = door(server, clock).read(HOST, { browser_tabs: {} }, (json) => json);
      await turn();
      clock.advance(DEADLINE_MS.read - 1);
      await turn();
      expect(requests[0]!.cancelled).toBe(false);
      clock.advance(1);
      await expect(end).resolves.toMatchObject({ kind: 'failed', reason: 'The Host did not answer in 10 s.', hostProblem: false });
      expect(requests[0]!.cancelled).toBe(true);
    });

    it('has no in-doubt end, and a late answer changes nothing', async () => {
      const clock = fakeClock();
      const { server, requests } = silentServer();
      const end = door(server, clock).read(HOST, {}, (json) => json);
      await turn();
      clock.advance(DEADLINE_MS.read);
      const result = await end;
      requests[0]!.ok('late');
      await turn();
      expect(result.kind).toBe('failed');
      expect(result).toMatchObject({ kind: 'failed', reason: 'The Host did not answer in 10 s.' });
    });

    it('counts the connect in its 10 s, and sends nothing when the connect is late', async () => {
      const clock = fakeClock();
      const { server, requests } = silentServer();
      let open!: () => void;
      const end = door(server, clock, () => new Promise<void>((resolve) => { open = resolve; })).read(HOST, {}, (json) => json);
      clock.advance(DEADLINE_MS.read);
      await expect(end).resolves.toMatchObject({ kind: 'failed' });
      open();
      await turn();
      expect(requests).toHaveLength(0);
    });

    it('fails with hostProblem when the Host could not be used at all', async () => {
      const connections: ServerConnections = { onServer: () => Promise.reject(new HostProblem({ kind: 'network', detail: 'no route' } as never)) };
      await expect(hostDoor(connections, fakeClock()).read(HOST, {}, (json) => json)).resolves.toMatchObject({ kind: 'failed', hostProblem: true });
    });

    it('cancels the request when the caller aborts, and fails', async () => {
      const { server, requests } = silentServer();
      const stop = new AbortController();
      const end = door(server, fakeClock()).read(HOST, {}, (json) => json, stop.signal);
      await turn();
      stop.abort();
      requests[0]!.fail(new HostServerError('cancelled', 'cancelled'));
      await expect(end).resolves.toMatchObject({ kind: 'failed' });
      expect(requests[0]!.cancelled).toBe(true);
    });
  });

  describe('a write', () => {
    it('ends answered when the Host answers in time, and tells `sending` once it left', async () => {
      const { server, requests } = silentServer();
      const sending = jest.fn();
      const end = door(server, fakeClock()).write(HOST, WRITE, sending);
      await turn();
      expect(sending).toHaveBeenCalledTimes(1);
      requests[0]!.ok({ changed: true });
      await expect(end).resolves.toEqual({ kind: 'answered', answer: { changed: true } });
    });

    it('is in doubt at 20 s, never failed, and the late answer comes as the end of the same send', async () => {
      const clock = fakeClock();
      const { server, requests } = silentServer();
      const end = door(server, clock).write(HOST, WRITE);
      await turn();
      clock.advance(DEADLINE_MS.write - 1);
      await turn();
      clock.advance(1);
      const result = await end;
      expect(result).toMatchObject({ kind: 'in-doubt', reason: 'The Host did not answer in 20 s.' });
      requests[0]!.ok('first answer');
      await expect((result as { late: Promise<unknown> }).late).resolves.toEqual({ kind: 'answered', answer: 'first answer' });
      expect(requests[0]!.cancelled).toBe(false);
    });

    it('fails, and sends nothing, when the Deadline passes before the Connection opened', async () => {
      const clock = fakeClock();
      const { server, requests } = silentServer();
      let open!: () => void;
      const sending = jest.fn();
      const end = door(server, clock, () => new Promise<void>((resolve) => { open = resolve; })).write(HOST, WRITE, sending);
      clock.advance(DEADLINE_MS.write);
      await expect(end).resolves.toMatchObject({ kind: 'failed' });
      open();
      await turn();
      expect(requests).toHaveLength(0);
      expect(sending).not.toHaveBeenCalled();
    });

    it('fails, with a refusal as its cause, when the Host refuses', async () => {
      const { server, requests } = silentServer();
      const end = door(server, fakeClock()).write(HOST, WRITE);
      await turn();
      const refusal = new HostServerError('failed', 'the name is taken');
      requests[0]!.fail(refusal);
      await expect(end).resolves.toMatchObject({ kind: 'failed', reason: 'the name is taken', cause: refusal });
    });
  });

  describe('a Say', () => {
    const SAY: SayRequest = { conversation: 'm-1', text: 'go on', request: 'r-say' as RequestId };

    it('carries its Request id to a Host Server that has say-request, and ends answered', async () => {
      const { server, requests } = silentServer();
      const sending = jest.fn();
      const end = door(server, fakeClock()).say(HOST, SAY, sending);
      await turn();
      expect(requests[0]!.payload).toEqual({ say: { conversation: 'm-1', text: 'go on', request: 'r-say' } });
      expect(sending).toHaveBeenCalledTimes(1);
      requests[0]!.ok({ index: 4 });
      await expect(end).resolves.toEqual({ kind: 'answered', answer: { index: 4 } });
    });

    it('ends a channel that ended before the `end` as a WriteChannelEnded, so the Lane sends the Say again', async () => {
      const { server, requests } = silentServer();
      const end = door(server, fakeClock()).say(HOST, SAY);
      await turn();
      requests[0]!.fail(new HostServerError('unavailable', 'the channel ended'));
      const result = await end;
      expect(result).toMatchObject({ kind: 'failed' });
      expect((result as { cause: unknown }).cause).toBeInstanceOf(WriteChannelEnded);
    });

    it('is in doubt at 20 s, and the late answer comes as the end of the same send', async () => {
      const clock = fakeClock();
      const { server, requests } = silentServer();
      const end = door(server, clock).say(HOST, SAY);
      await turn();
      clock.advance(DEADLINE_MS.write);
      const result = await end;
      expect(result).toMatchObject({ kind: 'in-doubt' });
      requests[0]!.ok({ index: 4 });
      await expect((result as { late: Promise<unknown> }).late).resolves.toEqual({ kind: 'answered', answer: { index: 4 } });
    });

    it('sends no Request id to a Host Server that lacks say-request, and never makes its lost channel a second send', async () => {
      const { server, requests } = silentServer({ kind: 'live', build: 'muxify old', protocol: 2, conversation: true });
      const end = door(server, fakeClock()).say(HOST, SAY);
      await turn();
      expect(requests[0]!.payload).toEqual({ say: { conversation: 'm-1', text: 'go on' } });
      requests[0]!.fail(new HostServerError('unavailable', 'the channel ended'));
      const result = await end;
      // The Host may have the text, and nothing makes a second send safe.
      expect(result).toMatchObject({ kind: 'in-doubt' });
    });

    it('waits for the hello before it decides whether to send the id', async () => {
      const { server, requests, become } = silentServer({ kind: 'starting' });
      const end = door(server, fakeClock()).say(HOST, SAY);
      await turn();
      expect(requests).toHaveLength(0);
      become({ kind: 'live', build: 'muxify test', protocol: 2, conversation: true, sayRequest: true });
      await turn();
      expect(requests[0]!.payload).toEqual({ say: { conversation: 'm-1', text: 'go on', request: 'r-say' } });
      requests[0]!.ok({});
      await expect(end).resolves.toMatchObject({ kind: 'answered' });
    });
  });
});
