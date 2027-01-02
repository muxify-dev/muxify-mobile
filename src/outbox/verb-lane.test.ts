import { createTestClock } from '@/lib/test-clock';

import { createLanes, type Lanes, type OutboxLink } from './outbox';
import {
  IDLE,
  step,
  type Guard,
  type GuardEvent,
  type Op,
  type VerbAnswer,
  type VerbFate,
} from './verb-lane';

const SPLIT = { kind: 'split', direction: 'right' } as const;
const SERVER = 100;
/** The Session's Op, and the Pane it made: `%5`, as the guarded line recorded it. */
const read = (held: number, error: string | null = null, serverPid = SERVER, madePane: string | null = '%5'): VerbAnswer => ({
  kind: 'read',
  held,
  serverPid,
  error,
  madePane,
  activePane: '%5',
});

/** Runs the events from idle and answers with the last guard and every effect but the Log lines. */
function after(events: GuardEvent[], from: Guard = IDLE) {
  let guard = from;
  const effects = [];
  for (const event of events) {
    const next = step(guard, event);
    guard = next.guard;
    effects.push(...next.effects.filter((effect) => effect.kind !== 'say'));
  }
  return { phase: guard.phase.kind, nextOp: guard.nextOp, effects };
}

const tapped = (guarded = true, serverPid: number | null = SERVER): Extract<GuardEvent, { kind: 'tapped' }> => ({
  kind: 'tapped',
  verb: SPLIT,
  session: '$1',
  guarded,
  serverPid,
});
const sent = (op: number, guarded = true) => ({ op: op as Op, tappedAt: 0, verb: SPLIT, session: '$1', guarded, serverPid: SERVER });

describe('the Verb guard', () => {
  it('checks the server before a waiting tap runs and expires it during a slow check', () => {
    const wait = step(IDLE, { ...tapped(), connected: false, tappedAt: 123 }, 500);
    expect(wait.guard.phase.kind).toBe('waiting');
    const check = step(wait.guard, { kind: 'connected' }, 30_122);
    expect(check.effects[0].kind).toBe('read');
    expect(step(check.guard, { kind: 'answered', answer: read(0) }, 30_123).effects.at(-1))
      .toMatchObject({ kind: 'settled', outcome: { kind: 'dropped' } });
  });

  it('a reply after 30 seconds can confirm the Op but cannot resend it', () => {
    const first = step(IDLE, tapped(), 1);
    const kept = step(first.guard, { kind: 'lost' }, 12);
    const check = step(kept.guard, { kind: 'connected' }, 300_001);
    for (const held of [0, 1]) {
      const result = step(check.guard, { kind: 'answered', answer: read(held) }, 300_002);
      expect(result.effects.at(-1)).toMatchObject({ kind: 'settled', outcome: { kind: held ? 'made' : 'dropped' } });
    }
  });

  it('sends a tapped verb with the next Op, and ends it when the Session shows that Op', () => {
    expect(after([tapped(), { kind: 'answered', answer: read(1) }])).toEqual({
      phase: 'idle',
      nextOp: 2,
      effects: [
        { kind: 'send', sent: sent(1) },
        { kind: 'settled', op: 1, outcome: { kind: 'made', paneId: '%5' } },
      ],
    });
  });

  it('names the active Pane when a line of a tmux below 3.2 could not record its Pane', () => {
    expect(after([tapped(false), { kind: 'answered', answer: read(1, null, SERVER, null) }]).effects.at(-1)).toEqual({
      kind: 'settled',
      op: 1,
      outcome: { kind: 'made', paneId: '%5' },
    });
  });

  it('drops a verb that ran and left no Pane to name', () => {
    expect(after([tapped(), { kind: 'answered', answer: read(1, null, SERVER, null) }]).effects.at(-1)).toEqual({
      kind: 'settled',
      op: 1,
      outcome: { kind: 'dropped', reason: 'tmux ran it but did not say which Pane it made' },
    });
  });

  it('refuses with the words of tmux when the Op did not go up', () => {
    expect(after([tapped(), { kind: 'answered', answer: read(0, 'no space for new pane') }]).effects.at(-1)).toEqual({
      kind: 'settled',
      op: 1,
      outcome: { kind: 'refused', error: 'no space for new pane' },
    });
  });

  it('keeps the verb across a break, and ends the tap without an error', () => {
    expect(after([tapped(), { kind: 'lost' }])).toMatchObject({
      phase: 'kept',
      effects: [{ kind: 'send' }, { kind: 'settled', op: 1, outcome: { kind: 'waits' } }],
    });
  });

  it('reads the Session on the next Connection, and ends with the Pane it made when the Op is at or above', () => {
    expect(after([tapped(), { kind: 'lost' }, { kind: 'connected' }, { kind: 'answered', answer: read(1) }])).toMatchObject({
      phase: 'idle',
      effects: [
        { kind: 'send' },
        { kind: 'settled', outcome: { kind: 'waits' } },
        { kind: 'read', sent: sent(1) },
        { kind: 'settled', op: 1, outcome: { kind: 'made', paneId: '%5' } },
      ],
    });
  });

  it('does not take the active Pane of a read after a break for the Pane the verb made', () => {
    const answer = { ...read(1, null, SERVER, null), activePane: '%9' };
    expect(after([tapped(), { kind: 'lost' }, { kind: 'connected' }, { kind: 'answered', answer }]).effects.at(-1)).toMatchObject({
      outcome: { kind: 'dropped' },
    });
  });

  it('sends the same Op again when the Session is below it', () => {
    const { phase, effects } = after([tapped(), { kind: 'lost' }, { kind: 'connected' }, { kind: 'answered', answer: read(0) }]);
    expect(phase).toBe('sending');
    expect(effects.at(-1)).toEqual({ kind: 'send', sent: sent(1) });
  });

  it.each([
    ['the tmux server started again', SERVER],
    ['the server of the tap is not known', null],
  ])('drops a kept verb and never sends it when %s', (_what, serverPid) => {
    const events: GuardEvent[] = [tapped(true, serverPid), { kind: 'lost' }, { kind: 'connected' }];
    const checking = events.reduce((guard, event) => step(guard, event).guard, IDLE);
    expect(step(checking, { kind: 'answered', answer: read(0, null, SERVER + 1) })).toEqual({
      guard: { nextOp: 2, phase: { kind: 'idle' } },
      effects: [
        { kind: 'say', line: 'Op 1 (split right in $1) dropped: the tmux server started again' },
        { kind: 'settled', op: 1, outcome: { kind: 'dropped', reason: 'the tmux server started again' } },
      ],
    });
  });

  it('keeps the verb when the Connection breaks again during the read', () => {
    expect(after([tapped(), { kind: 'lost' }, { kind: 'connected' }, { kind: 'lost' }, { kind: 'connected' }]).effects).toEqual([
      { kind: 'send', sent: sent(1) },
      { kind: 'settled', op: 1, outcome: { kind: 'waits' } },
      { kind: 'read', sent: sent(1) },
      { kind: 'read', sent: sent(1) },
    ]);
  });

  it.each([
    ['the Session is gone', { kind: 'gone' } as const, 'the Session is gone'],
    ['the read fails', { kind: 'failed', error: 'server exited' } as const, "the Session's Op did not read: server exited"],
  ])('drops the verb when %s', (_what, answer, reason) => {
    expect(after([tapped(), { kind: 'lost' }, { kind: 'connected' }, { kind: 'answered', answer }])).toMatchObject({
      phase: 'idle',
      effects: [
        { kind: 'send' },
        { kind: 'settled', outcome: { kind: 'waits' } },
        { kind: 'read' },
        { kind: 'settled', outcome: { kind: 'dropped', reason } },
      ],
    });
  });

  it('refuses a verb that is sent again after a break and that tmux refuses', () => {
    const events: GuardEvent[] = [tapped(), { kind: 'lost' }, { kind: 'connected' }, { kind: 'answered', answer: read(0) }];
    expect(after([...events, { kind: 'answered', answer: read(0, 'no space for new pane') }]).effects.at(-1)).toEqual({
      kind: 'settled',
      op: 1,
      outcome: { kind: 'refused', error: 'no space for new pane' },
    });
  });

  it('drops an unconfirmed verb of a tmux older than 3.2 at the break, and never reads it', () => {
    expect(after([tapped(false), { kind: 'lost' }, { kind: 'connected' }])).toMatchObject({
      phase: 'idle',
      effects: [
        { kind: 'send' },
        {
          kind: 'settled',
          outcome: {
            kind: 'dropped',
            reason: 'tmux is older than 3.2 and cannot refuse a copy, so it is not sent again',
          },
        },
      ],
    });
  });

  it('puts a verb that passes its Deadline in doubt, and a late answer still ends it', () => {
    const doubtful = after([tapped(), { kind: 'deadline', op: 1 as Op }]);
    expect(doubtful.phase).toBe('sending');
    expect(doubtful.effects).toEqual([
      { kind: 'send', sent: sent(1) },
      { kind: 'doubt', op: 1, reason: 'tmux did not answer in time' },
      { kind: 'settled', op: 1, outcome: { kind: 'waits' } },
    ]);
    expect(after([tapped(), { kind: 'deadline', op: 1 as Op }, { kind: 'answered', answer: read(1) }])).toMatchObject({
      phase: 'idle',
      effects: expect.arrayContaining([{ kind: 'settled', op: 1, outcome: { kind: 'made', paneId: '%5' } }]),
    });
  });

  it('ignores a Deadline of another Op, one that came after the answer, and a second one', () => {
    expect(after([tapped(), { kind: 'deadline', op: 7 as Op }]).effects).toEqual([{ kind: 'send', sent: sent(1) }]);
    expect(after([tapped(), { kind: 'answered', answer: read(1) }, { kind: 'deadline', op: 1 as Op }]).phase).toBe('idle');
    expect(after([tapped(), { kind: 'deadline', op: 1 as Op }, { kind: 'deadline', op: 1 as Op }]).effects).toHaveLength(3);
  });

  it('takes no second tap while one verb is unconfirmed', () => {
    expect(after([tapped(), tapped()])).toMatchObject({ nextOp: 2, effects: [{ kind: 'send' }] });
  });
});

/** Lanes of an Attach with no key to send: the verb Lane is what these tests run. */
function createVerbGuard(options: { say: (line: string) => void; onRefused: (error: string) => void }, clock = createTestClock()): Lanes {
  return createLanes({
    now: clock.now,
    clock,
    ttlMs: 0,
    onNotices: () => {},
    onMessage: () => {},
    onCleared: () => {},
    say: () => {},
    sayVerb: options.say,
    onRefused: options.onRefused,
  });
}

const NO_KEYS = {
  deliver: () => new Promise<never>(() => {}),
  bind: () => new Promise<never>(() => {}),
  readMark: () => new Promise<never>(() => {}),
  burn: () => new Promise<never>(() => {}),
};

describe('the Verb guard on a Connection', () => {
  const link = (answers: VerbAnswer[]): OutboxLink => ({
    ...NO_KEYS,
    verbServer: async () => ({ guarded: true, serverPid: SERVER }),
    runVerb: () => new Promise<VerbAnswer>(() => {}),
    readOp: async () => answers.shift() ?? { kind: 'gone' as const },
  });
  const quiet = () => createVerbGuard({ say: () => {}, onRefused: () => {} });
  const turn = () => new Promise((resolve) => setImmediate(resolve));

  it('tells how a tap ended once tmux answers, with the Pane it made', async () => {
    const verbs = quiet();
    const fates: VerbFate[] = [];
    verbs.connected({ ...link([]), runVerb: async () => read(1) });

    await verbs.runVerb(SPLIT, '$1', (fate) => fates.push(fate));

    expect(fates).toEqual([{ kind: 'made', paneId: '%5' }]);
  });

  it('tells how a tap ended after the break that ended its promise', async () => {
    const verbs = quiet();
    const fates: VerbFate[] = [];
    verbs.connected(link([read(1)]));
    const tap = verbs.runVerb(SPLIT, '$1', (fate) => fates.push(fate));
    await turn();

    verbs.lost();
    await tap;
    expect(fates).toEqual([]);

    verbs.connected(link([read(1)]));
    await turn();
    expect(fates).toEqual([{ kind: 'made', paneId: '%5' }]);
  });

  it('does not report a fate when the Lanes close', async () => {
    const closing = quiet();
    closing.connected(link([]));
    const heard: VerbFate[] = [];
    const sent = closing.runVerb(SPLIT, '$1', (fate) => heard.push(fate));
    await turn();
    closing.close();
    await sent;
    expect(heard).toEqual([]);
  });

  it('counts from each tap even when a previous verb is still in doubt', async () => {
    const clock = createTestClock(100);
    const verbs = createVerbGuard({ say: jest.fn(), onRefused: jest.fn() }, clock);
    const first = jest.fn();
    const second = jest.fn();
    const watch = { signal: new AbortController().signal, show: jest.fn() };
    verbs.connected(link([]));
    const sent = verbs.runVerb(SPLIT, '$1', first, undefined, watch);
    await turn();
    clock.advance(1000);
    const waiting = verbs.runVerb({ kind: 'new-window' }, '$1', second);
    verbs.lost();
    await sent;
    clock.advance(29_000);
    expect(watch.show).toHaveBeenLastCalledWith('unknown');
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    clock.advance(1000);
    await waiting;
    expect(second).toHaveBeenCalledWith({ kind: 'dropped', reason: 'tmux did not run it within 30 s' });
    const runVerb = jest.fn();
    verbs.connected({ ...link([read(0)]), runVerb });
    await turn();
    expect(first).toHaveBeenCalledWith({ kind: 'dropped', reason: 'tmux did not run it within 30 s' });
    expect(runVerb).not.toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
  });

  it('can close an unsent tap while the check is out, and ignores that answer on the next tap', async () => {
    const verbs = quiet();
    verbs.connected(link([]));
    verbs.lost();
    const stop = new AbortController();
    const first = verbs.runVerb(SPLIT, '$1', jest.fn(), undefined, { signal: stop.signal, show: jest.fn() });
    await turn();
    let reply!: (answer: VerbAnswer) => void;
    const runVerb = jest.fn(() => new Promise<VerbAnswer>(() => {}));
    verbs.connected({ ...link([]), runVerb, readOp: () => new Promise((resolve) => { reply = resolve; }) });
    stop.abort();
    await first;
    const confirmed = jest.fn();
    void verbs.runVerb(SPLIT, '$1', confirmed);
    await turn();
    reply(read(0));
    await turn();
    expect(confirmed).not.toHaveBeenCalled();
    expect(runVerb).toHaveBeenCalledTimes(1);
    verbs.close();
  });
});
