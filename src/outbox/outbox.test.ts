import { DEADLINE_MS, WriteChannelEnded, type HostCallEnd, type SayRequest, type WriteRequest } from '@/ssh/host-call';
import { HostServerError } from '@/ssh/host-server';
import type { Host } from '@/storage/records';
import { WriteOutcomeUnknown, type RequestId } from '@/topics/request';

import { editPause } from './edit-lane';
import type { EditChange, EntryId, LaneContext, SayChange, WriteChange } from './entry';
import { keyRule, newLane, type Key, type Lane, type PaneMark, type Seq } from './key-lane';
import { createLanes, createOutbox, type OutboxLink } from './outbox';
import { QUEUED, sayRule } from './say-lane';
import { IDLE, verbRule, type Guard, type VerbAnswer } from './verb-lane';
import { FIRST_SEND, writeRule } from './write-lane';

const HOST = { id: 'h1', displayName: 'Home' } as Host;
const request = (id: string): WriteRequest => ({ rename: { request: id as RequestId, name: 'api' } });
const REQUEST = request('r1');
const turn = () => new Promise((resolve) => setImmediate(resolve));

const failedEnd = (cause: unknown): HostCallEnd<unknown> => ({ kind: 'failed', reason: String(cause), hostProblem: false, cause });

/** A door whose sends the test answers by hand, in the order they went out. */
function fakeDoor() {
  const sends: {
    payload: unknown;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
    /** The send passed its Deadline; the returned function is its late end. */
    doubt: () => { answer: (value: unknown) => void; fail: (error: unknown) => void };
    sending?: () => void;
  }[] = [];
  const send = (_host: Host, payload: object, sending?: () => void) =>
        new Promise<HostCallEnd<unknown>>((end) => {
          sends.push({
            payload,
            sending,
            resolve: (answer) => end({ kind: 'answered', answer }),
            reject: (error) => end(failedEnd(error)),
            doubt: () => {
              let later!: (end: HostCallEnd<unknown>) => void;
              const late = new Promise<Exclude<HostCallEnd<unknown>, { kind: 'in-doubt' }>>((resolve) => { later = resolve as typeof later; });
              end({ kind: 'in-doubt', reason: 'The Host did not answer in 20 s.', late });
              return { answer: (answer) => later({ kind: 'answered', answer }), fail: (error) => later(failedEnd(error)) };
            },
          });
        });
  return { sends, door: { write: send, say: send } };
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
        new Promise<HostCallEnd<unknown>>((end) => {
          hosts.push(host);
          sends.push((error) => end(failedEnd(error)));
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

  it('is in doubt when a send passes its Deadline, never failed, and the caller gets its unsure end', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const id = outbox.put(write(door));
    const caught = outbox.send(write(door, 'session:$2', request('r2'))).catch((error: unknown) => error);
    sends[1]!.doubt();
    expect(await caught).toBeInstanceOf(WriteOutcomeUnknown);
    sends[0]!.doubt();
    await turn();
    expect(outbox.view(id)).toMatchObject({ kind: 'in-doubt' });
    expect(sends).toHaveLength(2);
  });

  it('moves an in-doubt Entry to confirmed when the late answer comes (R2)', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const id = outbox.put(write(door));
    const seen: string[] = [];
    outbox.onChange(id, (state) => seen.push(state.kind));
    const late = sends[0]!.doubt();
    await turn();
    expect(outbox.view(id).kind).toBe('in-doubt');
    late.answer({ ok: true });
    await turn();
    expect(outbox.view(id)).toEqual({ kind: 'confirmed', answer: { ok: true } });
    expect(seen).toEqual(['in-doubt', 'confirmed']);
  });

  it('moves an in-doubt Entry to refused when the Host refuses late, and keeps it in doubt when the channel ends late', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const refused = outbox.put(write(door, 'session:$1', request('a')));
    const ended = outbox.put(write(door, 'session:$2', request('b')));
    const lateRefusal = sends[0]!.doubt();
    const lateEnd = sends[1]!.doubt();
    await turn();
    lateRefusal.fail(new HostServerError('failed', 'the name is taken'));
    lateEnd.fail(new WriteChannelEnded(new HostServerError('unavailable', 'gone')));
    await turn();
    expect(outbox.view(refused)).toEqual({ kind: 'refused', reason: 'the name is taken' });
    expect(outbox.view(ended).kind).toBe('in-doubt');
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
    const typed = run(newLane('%1'), { kind: 'typed', key });
    expect(typed.effects).toEqual([]);
    const connected = keyRule.step(typed.state, { kind: 'connected' }, ctx);
    expect(connected.effects).toEqual([{ kind: 'read' }]);
  });

  it('written and not confirmed: the break keeps it, and the new Connection reads before it sends the same Seq again', () => {
    const live = run(newLane('%1'), { kind: 'connected' }, { kind: 'answered', result: mark(null) }, { kind: 'typed', key });
    expect(live.effects).toMatchObject([{ kind: 'deliver', batch: { seq: 1 } }]);
    const broken = run(live.state, { kind: 'lost' });
    expect(broken.state.seq).toBe(1);
    const back = keyRule.step(broken.state, { kind: 'connected' }, ctx);
    expect(back.effects).toEqual([{ kind: 'read' }]);
    const judged = keyRule.step(back.state, { kind: 'answered', result: mark(null) }, ctx);
    expect(judged.effects).toMatchObject([{ kind: 'deliver', batch: { seq: 1 } }]);
  });

  it('while its mark is read: a second break goes back to waiting and reads again', () => {
    const checking = run(newLane('%1'), { kind: 'typed', key }, { kind: 'connected' });
    expect(checking.state.phase.kind).toBe('checking');
    const second = run(checking.state, { kind: 'lost' }, { kind: 'connected' });
    expect(second.effects).toEqual([{ kind: 'read' }]);
    expect(second.state.pending).toBe(1);
  });

  it('confirmed before the break: the new Connection finds the Seq on the Pane and does not send it', () => {
    const live = run(newLane('%1'), { kind: 'connected' }, { kind: 'answered', result: mark(null) }, { kind: 'typed', key });
    const back = run(live.state, { kind: 'lost' }, { kind: 'connected' });
    const judged = keyRule.step(back.state, { kind: 'answered', result: mark(1) }, ctx);
    expect(judged.effects.filter((effect) => (effect as { kind: string }).kind === 'deliver')).toEqual([]);
    expect(judged.state.seq).toBeNull();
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

describe('the verb Deadline', () => {
  /** A clock that the test moves, so a Deadline of 20 s is a call. */
  function fakeClock() {
    let now = 0;
    const timers = new Map<number, { at: number; fire: () => void }>();
    let nextId = 1;
    return {
      now: () => now,
      after: (ms: number, fire: () => void) => {
        timers.set(nextId, { at: now + ms, fire });
        return nextId++;
      },
      cancel: (timer: unknown) => { timers.delete(timer as number); },
      advance(ms: number) {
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
  const mark = { serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true } as const;
  const answers: { resolve: (answer: VerbAnswer) => void }[] = [];
  const open = (clock: ReturnType<typeof fakeClock>) => {
    answers.length = 0;
    const all = createLanes({ now: clock.now, clock, ttlMs: 30_000, onNotices: () => {}, onMessage: () => {}, onCleared: () => {}, say: () => {}, sayVerb: () => {}, onRefused: () => {} });
    all.connected({
      deliver: async () => mark,
      bind: async () => ({ result: mark, landing: null }),
      readMark: async () => mark,
      burn: async () => 'gone',
      verbServer: async () => ({ guarded: true, serverPid: 7 }),
      runVerb: () => new Promise<VerbAnswer>((resolve) => { answers.push({ resolve }); }),
      readOp: () => new Promise(() => {}),
    });
    return all;
  };
  const split = { kind: 'split', direction: 'right' } as const;
  const tap = async (all: ReturnType<typeof open>) => {
    const entry = all.put({ kind: 'verb', target: { session: '$1' }, verb: split });
    await turn();
    return entry;
  };

  it('is 20 s, and a verb with no answer by then is in doubt, not failed', async () => {
    const clock = fakeClock();
    const all = open(clock);
    const id = await tap(all);
    clock.advance(DEADLINE_MS.verb - 1);
    expect(all.view(id).kind).toBe('waiting');
    clock.advance(1);
    await turn();
    expect(all.view(id)).toMatchObject({ kind: 'in-doubt' });
  });

  it('lets a late answer of tmux end the doubt as confirmed', async () => {
    const clock = fakeClock();
    const all = open(clock);
    const id = await tap(all);
    clock.advance(DEADLINE_MS.verb);
    await turn();
    answers[0]!.resolve({ kind: 'read', held: 1, serverPid: 7, error: null, madePane: '%9', activePane: '%9' });
    await turn();
    expect(all.view(id)).toEqual({ kind: 'confirmed', answer: '%9' });
  });

  it('starts no Deadline for a verb that tmux answers in time', async () => {
    const clock = fakeClock();
    const all = open(clock);
    const id = await tap(all);
    answers[0]!.resolve({ kind: 'read', held: 1, serverPid: 7, error: null, madePane: '%9', activePane: '%9' });
    await turn();
    clock.advance(DEADLINE_MS.verb * 2);
    await turn();
    expect(all.view(id)).toEqual({ kind: 'confirmed', answer: '%9' });
  });
});

describe('one Lane for each Target', () => {
  const link = (over: Partial<OutboxLink> = {}): OutboxLink => ({
    deliver: async () => ({ serverPid: 1, panePid: 2, program: 'zsh', ack: 1 as Seq, refusesCopies: true }),
    bind: async () => ({ result: 'gone', landing: null }),
    readMark: async () => ({ serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true }),
    burn: async () => 'gone',
    verbServer: async () => ({ guarded: true, serverPid: 7 }),
    runVerb: () => new Promise(() => {}),
    readOp: () => new Promise(() => {}),
    ...over,
  });
  const lanes = () =>
    createLanes({ now: () => 0, clock: { now: () => 0, after: () => null, cancel: () => {} }, ttlMs: 30_000, onNotices: () => {}, onMessage: () => {}, onCleared: () => {}, say: () => {}, sayVerb: () => {}, onRefused: () => {} });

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
        readMark: (paneId) => (paneId === '%91' ? new Promise(() => {}) : Promise.resolve(mark)),
        deliver: async (paneId, batch) => {
          delivered.push(`${paneId}:${batch.seq}`);
          return { ...mark, ack: batch.seq };
        },
      }),
    );
    const slow = all.put({ kind: 'keys', target: { pane: '%91' }, key: { kind: 'text', bytes: [97], gesture: false } });
    all.put({ kind: 'keys', target: { pane: '%92' }, key: { kind: 'text', bytes: [98], gesture: false } });
    await turn();
    expect(delivered).toEqual(['%92:1']);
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

describe('the edit Lane of a Window', () => {
  const edit = (via: EditChange['via'], id: string, window = '@1'): EditChange => ({ kind: 'edit-tabs', target: window, write: request(id), via });
  const lanesOptions = { now: () => 0, ttlMs: 30_000, onNotices: () => {}, onMessage: () => {}, onCleared: () => {}, say: () => {}, sayVerb: () => {}, onRefused: () => {} };
  const mark = { serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true } as const;
  const link = { deliver: async () => mark, readMark: async () => mark, burn: async () => 'gone', verbServer: async () => ({ guarded: true, serverPid: 7 }), runVerb: () => new Promise<VerbAnswer>(() => {}), readOp: () => new Promise(() => {}) } as unknown as OutboxLink;
  /** A clock whose timers the test runs. */
  const handClock = () => {
    const timers: { ms: number; run: () => void }[] = [];
    return { timers, clock: { now: () => 0, after: (ms: number, run: () => void) => { const timer = { ms, run }; timers.push(timer); return timer; }, cancel: (timer: unknown) => { const at = timers.indexOf(timer as never); if (at >= 0) timers.splice(at, 1); } } };
  };

  it('sends the edits of one Window in order, and does not hold another Window', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const first = outbox.send(edit(door, 'e1'));
    void outbox.send(edit(door, 'e2'));
    void outbox.send(edit(door, 'e3', '@2'));
    expect(sends.map((send) => send.payload)).toEqual([request('e1'), request('e3')]);
    sends[0]!.resolve('done');
    await expect(first).resolves.toBe('done');
    expect(sends[2]!.payload).toEqual(request('e2'));
  });

  it('holds an edit while the link is lost, and sends it when the link comes back', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const lanes = outbox.attach(lanesOptions);
    lanes.connected(link);
    lanes.lost();
    const sent = outbox.send(edit(door, 'e1'));
    await turn();
    expect(sends).toHaveLength(0);
    lanes.connected(link);
    expect(sends).toHaveLength(1);
    sends[0]!.resolve('done');
    await expect(sent).resolves.toBe('done');
  });

  it.each([
    ['the channel ends', (send: ReturnType<typeof fakeDoor>['sends'][number]) => send.reject(ended())],
    ['the Host cannot be reached', (send: ReturnType<typeof fakeDoor>['sends'][number]) => send.reject(new Error('no route to the Host'))],
    ['the Deadline passes', (send: ReturnType<typeof fakeDoor>['sends'][number]) => { send.doubt(); }],
  ])('sends the same request again, as often as needed, when %s', async (_name, fail) => {
    const { door, sends } = fakeDoor();
    const { timers, clock } = handClock();
    const outbox = createOutbox(HOST, clock);
    const sent = outbox.send(edit(door, 'e1'));
    for (const [index, ms] of [1000, 2000, 4000].entries()) {
      fail(sends[index]!);
      await turn();
      expect(outbox.view('edit-tabs:e1' as EntryId)).toEqual({ kind: 'waiting' });
      expect(timers.map((timer) => timer.ms)).toEqual([ms]);
      timers.shift()!.run();
    }
    expect(new Set(sends.map((send) => send.payload)).size).toBe(1);
    sends[3]!.resolve('done');
    await expect(sent).resolves.toBe('done');
  });

  it('ends an edit that the Host refuses, and goes on to the next one', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const refused = outbox.send(edit(door, 'e1')).catch((error: unknown) => error);
    void outbox.send(edit(door, 'e2'));
    const refusal = new HostServerError('failed', 'The Window is gone.');
    sends[0]!.reject(refusal);
    expect(await refused).toBe(refusal);
    expect(sends).toHaveLength(2);
  });

  it('stops dialing a Host that never answers, until a link comes back', async () => {
    expect(editPause(10)).toBe(30_000);
    expect(editPause(11)).toBeNull();
    const { door, sends } = fakeDoor();
    const { timers, clock } = handClock();
    const outbox = createOutbox(HOST, clock);
    const lanes = outbox.attach(lanesOptions);
    void outbox.send(edit(door, 'e1'));
    for (let index = 0; index < 11; index += 1) {
      sends[index]!.reject(new Error('no route to the Host'));
      await turn();
      timers.shift()?.run();
    }
    expect(sends).toHaveLength(11);
    lanes.connected(link);
    expect(sends).toHaveLength(12);
  });
});

const say = (via: SayChange['via'], request: string, conversation = 'm-1', text = 'go on'): SayChange => ({
  kind: 'say', target: conversation, say: { conversation, text, request: request as RequestId } satisfies SayRequest, via,
});

describe('the say Lane, with a break at each point', () => {
  it('sends a Say with its Request id, and answers the first answer of the Host', async () => {
    const { door, sends } = fakeDoor();
    const answer = createOutbox(HOST).send(say(door, 's1'));
    await turn();
    sends[0]!.resolve({ index: 4 });
    await expect(answer).resolves.toEqual({ index: 4 });
    expect(sends).toHaveLength(1);
  });

  it('sends the same Say again, one time, when the channel ends before the end', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const answer = outbox.send(say(door, 's1'));
    await turn();
    sends[0]!.reject(ended());
    await turn();
    expect(sends).toHaveLength(2);
    expect(outbox.view('say:s1' as EntryId)).toMatchObject({ kind: 'sent', tries: 2 });
    sends[1]!.resolve({ index: 4 });
    await expect(answer).resolves.toEqual({ index: 4 });
    expect(outbox.view('say:s1' as EntryId)).toEqual({ kind: 'confirmed', answer: { index: 4 } });
  });

  it('is in doubt when the second send gets no answer either, and the Say is never sent a third time', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const caught = outbox.send(say(door, 's1')).catch((error: unknown) => error);
    await turn();
    sends[0]!.reject(ended());
    await turn();
    sends[1]!.reject(ended());
    expect(await caught).toBeInstanceOf(WriteOutcomeUnknown);
    expect(sends).toHaveLength(2);
    expect(outbox.view('say:s1' as EntryId)).toMatchObject({ kind: 'in-doubt' });
  });

  it('is in doubt at its Deadline, and a late answer of the Host makes it confirmed (R2)', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const caught = outbox.send(say(door, 's1')).catch((error: unknown) => error);
    await turn();
    const late = sends[0]!.doubt();
    expect(await caught).toBeInstanceOf(WriteOutcomeUnknown);
    expect(outbox.view('say:s1' as EntryId)).toMatchObject({ kind: 'in-doubt' });
    late.answer({ index: 7 });
    await turn();
    expect(outbox.view('say:s1' as EntryId)).toEqual({ kind: 'confirmed', answer: { index: 7 } });
  });

  it('refuses a Say that the Host refuses, and sends nothing again', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const caught = outbox.send(say(door, 's1')).catch((error: unknown) => error);
    await turn();
    const refusal = new HostServerError('failed', 'The Adapter exited with status 1');
    sends[0]!.reject(refusal);
    expect(await caught).toBe(refusal);
    expect(sends).toHaveLength(1);
    expect(outbox.view('say:s1' as EntryId)).toEqual({ kind: 'refused', reason: 'The Adapter exited with status 1' });
  });

  it('holds the Says of one conversation in order: the second waits until the first ends', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    const first = outbox.send(say(door, 's1', 'm-1', 'one'));
    void outbox.send(say(door, 's2', 'm-1', 'two'));
    await turn();
    expect(sends).toHaveLength(1);
    expect(outbox.view('say:s2' as EntryId)).toEqual({ kind: 'waiting' });
    sends[0]!.resolve({});
    await first;
    await turn();
    expect(sends).toHaveLength(2);
    expect(outbox.view('say:s2' as EntryId)).toMatchObject({ kind: 'sent' });
  });

  it('goes on to the next Say when the one before it is in doubt', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    void outbox.send(say(door, 's1')).catch(() => {});
    void outbox.send(say(door, 's2')).catch(() => {});
    await turn();
    sends[0]!.doubt();
    await turn();
    expect(sends).toHaveLength(2);
  });

  it('does not make a slow Say of one conversation delay a Say of another, or a write (R4)', async () => {
    const { door, sends } = fakeDoor();
    const outbox = createOutbox(HOST);
    void outbox.send(say(door, 's1', 'm-1'));
    void outbox.send(say(door, 's2', 'm-2'));
    void outbox.send(write(door));
    await turn();
    expect(sends).toHaveLength(3);
  });

  describe('while an Attach\'s link is lost (R10)', () => {
    const attached = (outbox: ReturnType<typeof createOutbox>) => {
      const lanes = outbox.attach({ now: () => 0, ttlMs: 30_000, onNotices: () => {}, onMessage: () => {}, onCleared: () => {}, say: () => {}, sayVerb: () => {}, onRefused: () => {} });
      const mark = { serverPid: 1, panePid: 2, program: 'zsh', ack: null, refusesCopies: true } as const;
      const link = { deliver: async () => mark, readMark: async () => mark, burn: async () => 'gone', verbServer: async () => ({ guarded: true, serverPid: 7 }), runVerb: () => new Promise<VerbAnswer>(() => {}), readOp: () => new Promise(() => {}) } as unknown as OutboxLink;
      return { lanes, link };
    };

    it('holds a Say in its Lane, and sends it with its Request id when a try works', async () => {
      const { door, sends } = fakeDoor();
      const outbox = createOutbox(HOST);
      const { lanes, link } = attached(outbox);
      lanes.connected(link);
      lanes.lost();
      const sent = outbox.send(say(door, 's1'));
      await turn();
      expect(sends).toHaveLength(0);
      expect(outbox.view('say:s1' as EntryId)).toEqual({ kind: 'waiting' });
      lanes.connected(link);
      await turn();
      expect(sends).toHaveLength(1);
      sends[0]!.resolve({ index: 3 });
      await expect(sent).resolves.toEqual({ index: 3 });
    });

    it('sends a held Say by itself when the Attach ends, so it is never stuck', async () => {
      const { door, sends } = fakeDoor();
      const outbox = createOutbox(HOST);
      const { lanes, link } = attached(outbox);
      lanes.connected(link);
      lanes.lost();
      void outbox.send(say(door, 's1')).catch(() => {});
      await turn();
      expect(sends).toHaveLength(0);
      lanes.close();
      await turn();
      expect(sends).toHaveLength(1);
    });

    it('does not hold a write: a Host Write goes to the door at once', async () => {
      const { door, sends } = fakeDoor();
      const outbox = createOutbox(HOST);
      const { lanes, link } = attached(outbox);
      lanes.connected(link);
      lanes.lost();
      void outbox.send(write(door)).catch(() => {});
      await turn();
      expect(sends).toHaveLength(1);
    });
  });

  it('as a pure rule: queued until its turn, then a write\'s rule; a link event changes nothing', () => {
    const ctx: LaneContext = { now: 0, ttlMs: 0, maxBatchBytes: 0, nextSeq: 0 };
    expect(sayRule.afterBreak).toBe('send-again');
    expect(sayRule.step(QUEUED, { kind: 'lost' }, ctx)).toEqual({ state: QUEUED, effects: [] });
    expect(sayRule.step(QUEUED, { kind: 'answered', value: 1 }, ctx)).toEqual({ state: QUEUED, effects: [] });
    expect(sayRule.view(QUEUED, '' as EntryId)).toEqual({ kind: 'waiting' });
    const turnTaken = sayRule.step(QUEUED, { kind: 'turn' }, ctx);
    expect(turnTaken).toEqual({ state: FIRST_SEND, effects: [{ kind: 'send', again: false }] });
    expect(sayRule.step(FIRST_SEND, { kind: 'turn' }, ctx)).toEqual({ state: FIRST_SEND, effects: [] });
    expect(sayRule.step(FIRST_SEND, { kind: 'channel-ended' }, ctx).effects).toEqual([{ kind: 'send', again: true }]);
  });
});
