import { WriteChannelEnded, type WriteRequest } from '@/ssh/host-call';
import { HostServerError } from '@/ssh/host-server';
import type { Host } from '@/storage/records';
import { WriteOutcomeUnknown, type RequestId } from '@/topics/request';

import type { EntryId, LaneContext, WriteChange } from './entry';
import { keyRule, newLane, type Key, type Lane, type PaneMark, type Seq } from './key-lane';
import { createLanes, createOutbox, type OutboxLink } from './outbox';
import { IDLE, verbRule, type Guard, type VerbAnswer } from './verb-lane';
import { FIRST_SEND, writeRule } from './write-lane';

const HOST = { id: 'h1', displayName: 'Home' } as Host;
const request = (id: string): WriteRequest => ({ rename: { request: id as RequestId, name: 'api' } });
const REQUEST = request('r1');
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** A door whose sends the test answers by hand, in the order they went out. */
function fakeDoor() {
  const sends: { payload: unknown; resolve: (value: unknown) => void; reject: (error: unknown) => void; sending?: () => void }[] = [];
  return {
    sends,
    door: {
      write: (_host: Host, payload: object, sending?: () => void) =>
        new Promise<unknown>((resolve, reject) => {
          sends.push({ payload, resolve, reject, sending });
        }),
    },
  };
}

const write = (via: WriteChange['via'], target = 'session:$1', payload: WriteRequest = REQUEST): WriteChange => ({ kind: 'write', target, write: payload, via });
const ended = () => new WriteChannelEnded(new HostServerError('unavailable', 'gone'));

describe('the write Lane, with a break at each point', () => {
  it('answers the Host\'s first answer', async () => {
    const { door, sends } = fakeDoor();
    const answer = createOutbox(HOST).send(write(door));
    sends[0]!.resolve({ ok: true });
    await expect(answer).resolves.toEqual({ ok: true });
    expect(sends).toHaveLength(1);
  });

  it('sends the same request again, one time, when the channel ends before the end', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const answer = outbox.send(write(door));
    sends[0]!.reject(ended());
    await turn();
    expect(sends).toHaveLength(2);
    expect(sends[1]!.payload).toBe(sends[0]!.payload);
    sends[1]!.resolve('first answer');
    await expect(answer).resolves.toBe('first answer');
  });

  it('sends both times to the Host record that its caller gave, also when the Host record changes meanwhile', async () => {
    const hosts: Host[] = [];
    const sends: ((error: unknown) => void)[] = [];
    const door = {
      write: (host: Host) =>
        new Promise<unknown>((_resolve, reject) => {
          hosts.push(host);
          sends.push(reject);
        }),
    };
    const outbox = createOutbox(HOST);
    const given = { ...HOST, displayName: 'given' } as Host;
    outbox.refresh(given);
    void outbox.send(write(door)).catch(() => {});
    outbox.refresh({ ...HOST, displayName: 'later' } as Host);
    sends[0]!(ended());
    await turn();
    expect(hosts.map((host) => host.displayName)).toEqual(['given', 'given']);
  });

  it('tells the screen only the first send, with its `sending` callback', async () => {
    const { door, sends } = fakeDoor();
    const sending = jest.fn();
    void createOutbox(HOST).send({ ...write(door), sending }).catch(() => {});
    sends[0]!.reject(ended());
    await turn();
    expect(sends[0]!.sending).toBe(sending);
    expect(sends[1]!.sending).toBeUndefined();
  });

  it('is in doubt when the second send gets no answer either, and a Request is never sent a third time', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const answer = outbox.send(write(door));
    const caught = answer.catch((error: unknown) => error);
    sends[0]!.reject(ended());
    await turn();
    sends[1]!.reject(ended());
    expect(await caught).toBeInstanceOf(WriteOutcomeUnknown);
    expect(sends).toHaveLength(2);
    expect(outbox.view('write:r1' as EntryId)).toMatchObject({ kind: 'in-doubt' });
  });

  it('is in doubt, with the cause, when the second send fails some other way', async () => {
    const { door, sends } = fakeDoor();
    const caught = createOutbox(HOST).send(write(door)).catch((error: unknown) => error);
    sends[0]!.reject(ended());
    await turn();
    const cause = new Error('no Connection');
    sends[1]!.reject(cause);
    expect(await caught).toMatchObject({ resent: true, cause });
  });

  it('throws a refusal as it is, and sends nothing again', async () => {
    const { door, sends } = fakeDoor();
    const refusal = new HostServerError('failed', 'the name is taken');
    const caught = createOutbox(HOST).send(write(door)).catch((error: unknown) => error);
    sends[0]!.reject(refusal);
    expect(await caught).toBe(refusal);
    expect(sends).toHaveLength(1);
  });

  it('shows its Entry as sent, then confirmed, and tells a listener', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const id = outbox.put(write(door));
    const seen: string[] = [];
    outbox.onChange(id, (state) => seen.push(state.kind));
    expect(outbox.view(id).kind).toBe('sent');
    sends[0]!.resolve('ok');
    await turn();
    expect(outbox.view(id)).toEqual({ kind: 'confirmed', answer: 'ok' });
    expect(seen).toEqual(['confirmed']);
  });

  it('as a pure rule: a break sends again once, and a link event changes nothing', () => {
    expect(writeRule.afterBreak).toBe('send-again');
    const ctx = { now: 0, ttlMs: 0, maxBatchBytes: 0, nextSeq: 0 };
    expect(writeRule.step(FIRST_SEND, { kind: 'lost' }, ctx)).toEqual({ state: FIRST_SEND, effects: [] });
    const again = writeRule.step(FIRST_SEND, { kind: 'channel-ended' }, ctx);
    expect(again).toMatchObject({ state: { phase: 'sending', tries: 2 }, effects: [{ kind: 'send', again: true }] });
    expect(writeRule.step(again.state, { kind: 'channel-ended' }, ctx).effects).toMatchObject([{ kind: 'settled', end: { kind: 'in-doubt' } }]);
  });
});

describe('the key Lane, with a break at each point', () => {
  const ctx: LaneContext = { now: 1_000, ttlMs: 30_000, maxBatchBytes: 2048, nextSeq: 1 };
  const key: Key = { kind: 'text', bytes: [97], gesture: false };
  const mark = (ack: number | null): PaneMark => ({ serverPid: 1, panePid: 2, program: 'zsh', ack: ack as Seq | null, refusesCopies: true });
  const run = (lane: Lane, ...events: Parameters<typeof keyRule.step>[1][]) =>
    events.reduce<{ state: Lane; effects: readonly unknown[] }>((from, event) => keyRule.step(from.state, event, ctx), { state: lane, effects: [] });

  it('asks first after a break', () => expect(keyRule.afterBreak).toBe('ask-first'));

  it('typed with no Connection: the key waits, and the new Connection reads the mark before it sends', () => {
    const typed = run(newLane('%1', false), { kind: 'typed', key });
    expect(typed.effects).toEqual([]);
    const connected = keyRule.step(typed.state, { kind: 'connected' }, ctx);
    expect(connected.effects).toEqual([{ kind: 'read' }]);
  });

  it('written and not confirmed: the break keeps it, and the new Connection reads before it sends the same Seq again', () => {
    const live = run(newLane('%1', true), { kind: 'answered', result: mark(null) }, { kind: 'typed', key });
    expect(live.effects).toMatchObject([{ kind: 'deliver', batch: { seq: 1 } }]);
    const broken = run(live.state, { kind: 'lost' });
    expect(broken.state.unconfirmed?.seq).toBe(1);
    const back = keyRule.step(broken.state, { kind: 'connected' }, ctx);
    expect(back.effects).toEqual([{ kind: 'read' }]);
    const judged = keyRule.step(back.state, { kind: 'answered', result: mark(null) }, ctx);
    expect(judged.effects).toMatchObject([{ kind: 'deliver', batch: { seq: 1 } }]);
  });

  it('while its mark is read: a second break goes back to waiting and reads again', () => {
    const checking = run(newLane('%1', false), { kind: 'typed', key }, { kind: 'connected' });
    expect(checking.state.phase.kind).toBe('checking');
    const second = run(checking.state, { kind: 'lost' }, { kind: 'connected' });
    expect(second.effects).toEqual([{ kind: 'read' }]);
    expect(second.state.waiting).toHaveLength(1);
  });

  it('confirmed before the break: the new Connection finds the Seq on the Pane and does not send it', () => {
    const live = run(newLane('%1', true), { kind: 'answered', result: mark(null) }, { kind: 'typed', key });
    const back = run(live.state, { kind: 'lost' }, { kind: 'connected' });
    const judged = keyRule.step(back.state, { kind: 'answered', result: mark(1) }, ctx);
    expect(judged.effects.filter((effect) => (effect as { kind: string }).kind === 'deliver')).toEqual([]);
    expect(judged.state.unconfirmed).toBeNull();
  });
});

describe('the verb Lane, with a break at each point', () => {
  const ctx: LaneContext = { now: 0, ttlMs: 0, maxBatchBytes: 0, nextSeq: 1 };
  const split = { kind: 'tapped', verb: { kind: 'split', direction: 'right' }, session: '$1', guarded: true, serverPid: 7 } as const;
  const read = (held: number, serverPid = 7): VerbAnswer => ({ kind: 'read', held, serverPid, error: null, madePane: '%5', activePane: '%5' });
  const to = (guard: Guard, ...events: Parameters<typeof verbRule.step>[1][]) =>
    events.reduce<{ state: Guard; effects: readonly unknown[] }>((from, event) => verbRule.step(from.state, event, ctx), { state: guard, effects: [] });
  const kinds = (effects: readonly unknown[]) => effects.map((effect) => (effect as { kind: string }).kind);

  it('asks first after a break', () => expect(verbRule.afterBreak).toBe('ask-first'));

  it('while sent: the break keeps it, and tmux that did not run it gets it again with the same Op', () => {
    const sent = to(IDLE, split);
    const kept = to(sent.state, { kind: 'lost' });
    expect(kept.state.phase.kind).toBe('kept');
    const checking = to(kept.state, { kind: 'connected' });
    expect(kinds(checking.effects)).toEqual(['read']);
    const again = to(checking.state, { kind: 'answered', answer: read(0) });
    expect(again.effects).toContainEqual(expect.objectContaining({ kind: 'send', sent: expect.objectContaining({ op: 1 }) }));
  });

  it('while sent: tmux that ran it before the break settles it as made, and sends nothing', () => {
    const checking = to(IDLE, split, { kind: 'lost' }, { kind: 'connected' });
    const done = to(checking.state, { kind: 'answered', answer: read(1) });
    expect(kinds(done.effects)).not.toContain('send');
    expect(done.effects).toContainEqual({ kind: 'settled', op: 1, outcome: { kind: 'made', paneId: '%5' } });
  });

  it('while its Op is read: a second break keeps it, and the next Connection reads again', () => {
    const second = to(IDLE, split, { kind: 'lost' }, { kind: 'connected' }, { kind: 'lost' }, { kind: 'connected' });
    expect(kinds(second.effects)).toEqual(['read']);
  });

  it('while its Op is read: a tmux server that started again drops it, and nothing is sent twice', () => {
    const checking = to(IDLE, split, { kind: 'lost' }, { kind: 'connected' });
    const dropped = to(checking.state, { kind: 'answered', answer: read(0, 8) });
    expect(dropped.effects).toContainEqual(expect.objectContaining({ kind: 'settled', outcome: expect.objectContaining({ kind: 'dropped' }) }));
    expect(kinds(dropped.effects)).not.toContain('send');
  });

  it('on a tmux that cannot refuse a copy: the break drops it', () => {
    const dropped = to(IDLE, { ...split, guarded: false }, { kind: 'lost' });
    expect(dropped.effects).toContainEqual(expect.objectContaining({ kind: 'settled', outcome: expect.objectContaining({ kind: 'dropped' }) }));
  });
});

describe('one Lane for each Target', () => {
  const link = (over: Partial<OutboxLink> = {}): OutboxLink => ({
    deliver: async () => ({ serverPid: 1, panePid: 2, program: 'zsh', ack: 1 as Seq, refusesCopies: true }),
    readMark: async () => ({ serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true }),
    burn: async () => 'gone',
    verbServer: async () => ({ guarded: true, serverPid: 7 }),
    runVerb: () => new Promise(() => {}),
    readOp: () => new Promise(() => {}),
    ...over,
  });
  const lanes = () =>
    createLanes({ now: () => 0, ttlMs: 30_000, onNotices: () => {}, onMessage: () => {}, onCleared: () => {}, say: () => {}, sayVerb: () => {}, onRefused: () => {} });

  it('a write that never answers does not delay a write on another Target', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const slow = outbox.put(write(door, 'session:$1', request('slow')));
    const quick = outbox.put(write(door, 'session:$2', request('quick')));
    sends[1]!.resolve('done');
    await turn();
    expect(outbox.view(quick)).toEqual({ kind: 'confirmed', answer: 'done' });
    expect(outbox.view(slow).kind).toBe('sent');
  });

  it('a Pane whose mark never answers does not delay the keys of another Pane', async () => {
    const delivered: string[] = [];
    const mark = { serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true } as const;
    const all = lanes();
    all.connected(
      link({
        readMark: (paneId) => (paneId === '%slow' ? new Promise(() => {}) : Promise.resolve(mark)),
        deliver: async (paneId, batch) => {
          delivered.push(`${paneId}:${batch.seq}`);
          return { ...mark, ack: batch.seq };
        },
      }),
    );
    const slow = all.put({ kind: 'keys', target: { pane: '%slow' }, key: { kind: 'text', bytes: [97], gesture: false } });
    all.put({ kind: 'keys', target: { pane: '%quick' }, key: { kind: 'text', bytes: [98], gesture: false } });
    await turn();
    expect(delivered).toEqual(['%quick:1']);
    expect(all.view(slow)).toEqual({ kind: 'waiting' });
  });

  it('a verb that tmux never answers does not delay the keys of a Pane', async () => {
    const delivered: string[] = [];
    const mark = { serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true } as const;
    const all = lanes();
    all.connected(
      link({
        readMark: async () => mark,
        deliver: async (paneId, batch) => {
          delivered.push(`${paneId}:${batch.seq}`);
          return { ...mark, ack: batch.seq };
        },
      }),
    );
    const verb = all.put({ kind: 'verb', target: { session: '$1' }, verb: { kind: 'split', direction: 'right' } });
    all.put({ kind: 'keys', target: { pane: '%1' }, key: { kind: 'text', bytes: [97], gesture: false } });
    await turn();
    expect(delivered).toEqual(['%1:1']);
    expect(all.view(verb).kind).toBe('waiting');
  });
});
