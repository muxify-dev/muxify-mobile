import {
  newLane,
  noticesOf,
  keyRule,
  type DeliverResult,
  type Effect,
  type Key,
  type Lane,
  type LaneEvent,
  type Typed,
  type MessageId,
  type PaneMark,
  type Seq,
} from './key-lane';

const noticeOf = (lane: Lane) => noticesOf(lane)[0] ?? null;
function shown(key: Key): string {
  switch (key.kind) {
    case 'text': return key.gesture ? '' : new TextDecoder().decode(new Uint8Array(key.bytes));
    case 'key': return key.key === 'Up' ? '↑' : key.key === 'Left' ? '←' : key.key === 'Enter' ? '⏎' : String(key.key);
    case 'clear': return 'Clear';
    case 'binding': return key.keys.join(' ');
    case 'paste': return key.text.replace(/\n/g, '⏎') + (key.message ? '⏎' : '');
  }
}

const seq = (value: number) => value as Seq;
const text = (value: string): Key => ({ kind: 'text', bytes: [...new TextEncoder().encode(value)], gesture: false });
const wheel = (value: string): Key => ({ kind: 'text', bytes: [...new TextEncoder().encode(value)], gesture: true });
const message = 'm1' as MessageId;
const named = (key: string): Key => ({ kind: 'key', key });
const paste = (value: string, submit = false): Key => ({ kind: 'paste', text: value, message: submit ? message : null });
const clear: Key = { kind: 'clear' };
const typed = (key: Key): LaneEvent => ({ kind: 'typed', key });
const mark = (over: Partial<PaneMark> = {}): PaneMark => ({
  serverPid: 100,
  panePid: 200,
  program: 'zsh',
  ack: null,
  refusesCopies: true,
  ...over,
});
const answered = (result: DeliverResult): LaneEvent => ({ kind: 'answered', result });
const parked = (...keys: Key[]): LaneEvent => ({ kind: 'parked', keys: keys.map((key): Typed => ({ ...key, typedAt: 1_000 })) });

/**
 * A Lane with the Outbox's part played by hand: the clock, and the Seq count
 * that only grows. Every effect the Lane asked for is kept in order.
 */
function driver(connected: boolean, options: { maxBatchBytes?: number; ttlMs?: number } = {}) {
  let lane: Lane = newLane('%1');
  let nextSeq = 1;
  let now = 1_000;
  const effects: Effect[] = [];
  const run = {
    get lane() {
      return lane;
    },
    effects,
    /** The Batches written so far, as `seq:preview`. */
    delivered: () =>
      effects.flatMap((effect) => (effect.kind === 'deliver' ? [`${effect.batch.seq}:${shown(effect.batch.key)}`] : [])),
    wait(ms: number) {
      now += ms;
    },
    send(...events: LaneEvent[]) {
      for (const event of events) {
        const next = keyRule.step(lane, event, {
          now,
          ttlMs: options.ttlMs ?? 30_000,
          maxBatchBytes: options.maxBatchBytes ?? 2048,
          nextSeq: seq(nextSeq),
        });
        if (next.state.seq === nextSeq) nextSeq += 1;
        lane = next.state;
        effects.push(...next.effects);
      }
    },
  };
  if (connected) {
    run.send({ kind: 'connected' });
    effects.length = 0;
  }
  return run;
}

/** A Lane that is live, with a witness, and nothing pending. */
function live() {
  const run = driver(true);
  run.send(answered(mark()));
  run.effects.length = 0;
  return run;
}

describe('a live Lane', () => {
  it('reads the mark of a new Pane before it sends, and then sends what was typed meanwhile', () => {
    const run = driver(true);
    run.send(typed(text('ls')), typed(named('Enter')));
    expect(run.delivered()).toEqual([]);
    run.send(answered(mark()));
    expect(run.delivered()).toEqual(['1:ls']);
    expect(run.lane.phase).toEqual({ kind: 'live' });
  });

  it('has one Batch in flight, and merges the text typed during the round trip', () => {
    const run = live();
    run.send(typed(text('a')), typed(text('b')), typed(text('c')));
    expect(run.delivered()).toEqual(['1:a']);
    run.send(answered(mark({ ack: seq(1) })));
    expect(run.delivered()).toEqual(['1:a', '2:bc']);
  });

  it('sends one Key in each Batch, in the order typed', () => {
    const run = live();
    run.send(typed(text('a')), typed(text('b')), typed(named('Up')), typed(text('c')), typed(named('Enter')));
    for (const ack of [1, 2, 3, 4]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.delivered()).toEqual(['1:a', '2:b', '3:↑', '4:c', '5:⏎']);
  });

  it('splits text that is longer than one line can carry', () => {
    const run = driver(true, { maxBatchBytes: 4 });
    run.send(answered(mark()), typed(text('x')), typed(text('abcdefghij')));
    for (const ack of [1, 2, 3]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.delivered()).toEqual(['1:x', '2:abcd', '3:efgh', '4:ij']);
  });

  it('splits long text between characters, never inside one', () => {
    const run = driver(true, { maxBatchBytes: 4 });
    run.send(answered(mark()), typed(text('x')), typed(text('aé漢b')));
    for (const ack of [1, 2, 3]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.delivered()).toEqual(['1:x', '2:aé', '3:漢b']);
  });

  it.each([mark(), { refused: 'no' }, 'gone'] as DeliverResult[])('loses only a count on failed delivery %#', (reply) => {
    const run = live();
    run.send(typed(text('a')), typed(named('Enter')), answered(reply));
    expect(noticeOf(run.lane)).toEqual({ kind: 'lost', paneId: '%1', at: 1000, count: 2, paste: false });
    expect(run.lane.pending).toBe(0);
  });
});

describe('a Lane across a break', () => {
  it('sends the unconfirmed Batch again with the same Seq and the same Key', () => {
    const run = live();
    run.send(typed(text('abc')), typed(text('def')), { kind: 'lost' }, { kind: 'connected' });
    expect(run.effects.at(-1)).toEqual({ kind: 'read' });
    run.send(answered(mark()));
    expect(run.delivered()).toEqual(['1:abc', '1:abc']);
    run.send(answered(mark({ ack: seq(1) })));
    expect(run.delivered()).toEqual(['1:abc', '1:abc', '2:def']);
  });

  it('does not send a Batch again when the Pane already has it', () => {
    const run = live();
    run.send(typed(text('abc')), { kind: 'lost' }, typed(text('def')), { kind: 'connected' });
    run.send(answered(mark({ ack: seq(1) })));
    expect(run.delivered()).toEqual(['1:abc', '2:def']);
  });

  it('keeps the order of keys typed while there is no Connection', () => {
    const run = live();
    run.send({ kind: 'lost' }, typed(text('a')), typed(named('Left')), typed(text('b')));
    expect(run.delivered()).toEqual([]);
    expect(noticeOf(run.lane)).toEqual({ kind: 'waiting', paneId: '%1' });
    run.send({ kind: 'connected' }, answered(mark()));
    for (const ack of [1, 2]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.delivered()).toEqual(['1:a', '2:←', '3:b']);
  });

  it('sends nothing before the mark of the new Connection is back', () => {
    const run = live();
    run.send({ kind: 'lost' }, typed(text('a')), { kind: 'connected' }, typed(text('b')));
    expect(run.delivered()).toEqual([]);
  });

  it('ignores an answer that arrives after the Connection ended', () => {
    const run = live();
    run.send(typed(text('a')), { kind: 'lost' }, answered(mark({ ack: seq(1) })));
    expect(run.lane.pending).toBe(1);
  });

  it('only a count survives an unsafe ending, and the next key goes immediately', () => {
    const run = live();
    run.send({ kind: 'lost' }, typed(text('abc')), typed(named('Enter')), { kind: 'connected' }, answered(mark()));
    expect(run.delivered()).toEqual([]);
    expect(noticeOf(run.lane)).toEqual({ kind: 'lost', paneId: '%1', at: 1000, count: 4, paste: false });
    run.send(typed(text('a')));
    expect(run.delivered()).toEqual(['1:a']);
    run.send({ kind: 'dismissed' });
    expect(noticeOf(run.lane)).toBeNull();
  });

  it.each([mark({ program: 'vim' }), mark({ serverPid: 21 }), mark({ panePid: 32 }), 'gone'] as DeliverResult[])(
    'checks identity and program before sending again %#', (reply) => {
      const run = live();
      run.send(typed(text('a')), { kind: 'lost' }, { kind: 'connected' }, answered(reply));
      expect(run.delivered()).toHaveLength(1);
      expect(noticeOf(run.lane)).toMatchObject({ kind: 'lost', count: 1 });
      expect(run.lane.owed).toBe(reply === 'gone' ? 0 : 1);
    },
  );

  it('burns the number again on the next Connection until the mark covers it', () => {
    const run = live();
    run.send(typed(named('Enter')), { kind: 'lost' }, { kind: 'connected' }, answered(mark()));
    expect(run.effects.at(-1)).toEqual({ kind: 'burn', seq: 1 });
    run.send({ kind: 'lost' }, { kind: 'connected' });
    expect(run.effects.slice(-2)).toEqual([{ kind: 'burn', seq: 1 }, { kind: 'read' }]);
    run.send({ kind: 'burned', result: mark({ ack: seq(1) }) }, answered(mark({ ack: seq(1) })));
    expect(run.lane.owed).toBe(0);
  });

  it('does not send keys to a Pane that tmux never made', () => {
    const run = live();
    run.send(typed(text('a')), parked(text('b'), paste('c')), answered(mark({ ack: seq(1) })));
    expect(run.delivered()).toEqual(['1:a']);
    expect(noticeOf(run.lane)).toMatchObject({ kind: 'lost', count: 1, paste: true });
  });

  it.each([29_999, 30_000, 30_001])('uses a strict age limit at %i ms', (age) => {
    const run = live();
    run.send({ kind: 'lost' }, typed(text('a')));
    run.wait(age);
    run.send({ kind: 'connected' }, answered(mark()));
    expect(run.delivered()).toHaveLength(age < 30_000 ? 1 : 0);
  });
});

describe('a clear', () => {
  it('lands after the text that waits before it, as a Batch of its own', () => {
    const run = live();
    run.send(typed(text('ls')), typed(clear), typed(text('x')));
    for (const ack of [1, 2]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.delivered()).toEqual(['1:ls', '2:Clear', '3:x']);
  });

});

describe('a paste', () => {
  it('lands after the text that waits before it, and is never merged with it', () => {
    const run = live();
    run.send(typed(text('a')), typed(text('b')), typed(paste('xyz')), typed(text('c')));
    for (const ack of [1, 2, 3]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.delivered()).toEqual(['1:a', '2:b', '3:xyz', '4:c']);
  });

  it('is one Batch, however long', () => {
    const run = driver(true, { maxBatchBytes: 4 });
    run.send(answered(mark()), typed(paste('abcdefghij')));
    expect(run.delivered()).toEqual(['1:abcdefghij']);
  });

  it('is confirmed without a resend when the Pane took it before the break', () => {
    const run = live();
    run.send(typed(paste('a\nb', true)), { kind: 'lost' }, { kind: 'connected' }, answered(mark({ ack: seq(1) })));
    expect(run.delivered()).toEqual(['1:a⏎b⏎']);
    expect(run.lane.phase).toEqual({ kind: 'live' });
    expect(noticeOf(run.lane)).toBeNull();
  });

  it.each([true, false])('does not replay a paste whether or not tmux guards copies (%s)', (refusesCopies) => {
    const run = live();
    run.send(typed(paste('hello')), { kind: 'lost' }, { kind: 'connected' }, answered(mark({ refusesCopies })));
    expect(run.delivered()).toHaveLength(1);
    expect(noticeOf(run.lane)).toEqual({ kind: 'lost', paneId: '%1', count: 0, paste: true, at: 1000 });
  });

  it('a Composer message and later keys have separate fates', () => {
    const run = live();
    run.send(typed(paste('hello', true)), { kind: 'lost' }, { kind: 'connected' }, answered(mark()));
    expect(noticeOf(run.lane)).toMatchObject({ kind: 'held', message: true, preview: 'hello⏎' });
    run.send(typed(text('x')), { kind: 'released', id: message }, answered(mark({ ack: seq(2) })));
    expect(run.delivered()).toEqual(['1:hello⏎', '2:x', '3:hello⏎']);
  });
});

describe('gesture bytes', () => {
  it('go to a live Pane like typed bytes, apart from them', () => {
    const run = live();
    run.send(typed(text('a')), typed(text('b')), typed(wheel('W')), typed(wheel('W')), typed(text('c')));
    for (const ack of [1, 2, 3]) run.send(answered(mark({ ack: seq(ack) })));
    expect(run.effects.filter((effect) => effect.kind === 'deliver').map((effect) => effect.batch.key)).toEqual([
      text('a'),
      text('b'),
      wheel('WW'),
      text('c'),
    ]);
  });

  it('are dropped on a break, in flight or waiting, and counted', () => {
    const run = live();
    run.send(typed(wheel('W')), typed(text('a')), typed(wheel('W')), { kind: 'lost' });
    expect(run.effects.at(-1)).toEqual({ kind: 'gestures-dropped', count: 2 });
    expect(run.lane.seq).toBeNull();
    expect(run.lane.pending).toBe(1);
  });

  it('are dropped when made with no live Pane, and never shown', () => {
    const run = live();
    run.send({ kind: 'lost' }, typed(wheel('W')));
    expect(run.effects.at(-1)).toEqual({ kind: 'gestures-dropped', count: 1 });
    expect(noticeOf(run.lane)).toBeNull();
  });

  it('are not held when tmux refuses them', () => {
    const run = live();
    run.send(typed(wheel('W')), typed(text('a')), answered({ refused: 'no' }));
    expect(run.lane.phase).toEqual({ kind: 'live' });
    expect(run.delivered()).toEqual(['1:', '2:a']);
  });
});

describe('which keys are safe to send after a break', () => {
  it.each([
    [text('ls -la ~/x'), true],
    [text('héllo 漢字'), true],
    [text('\x1b[A\x1bOB\x1b[C\x1b[D'), true],
    [text('a\r'), false],
    [text('\t'), false],
    [text('\x7f'), false],
    [text('\x1b'), false],
    [text('\x1b[5~'), false],
    [paste('ls -la ~/x 漢字'), false],
    [paste('a\nb'), false],
    [paste('a\tb'), false],
    [paste('a\x7f'), false],
    [paste('ls', true), false],
    [named('Up'), true],
    [named('Left'), true],
    [named('~'), true],
    [named('Enter'), false],
    [named('C-c'), false],
    [named('M-b'), false],
    [named('Escape'), false],
    [{ kind: 'key', key: { key: 'Down', ctrl: false, alt: false, shift: false } }, true],
    [{ kind: 'key', key: { key: 'a', ctrl: false, alt: false, shift: true } }, true],
    [{ kind: 'key', key: { key: 'Down', ctrl: false, alt: false, shift: true } }, false],
    [{ kind: 'key', key: { key: 'c', ctrl: true, alt: false, shift: false } }, false],
    [{ kind: 'key', key: { key: 'Enter', ctrl: false, alt: false, shift: true } }, false],
    [{ kind: 'binding', keys: ['C-b', 'c'] }, false],
    [{ kind: 'binding', keys: ['Up'] }, false],
    [clear, false],
  ] as [Key, boolean][])('%j is %s', (key, safe) => {
    const run = live();
    run.send({ kind: 'lost' }, typed(key), { kind: 'connected' }, answered(mark()));
    expect(run.delivered()).toHaveLength(safe ? 1 : 0);
  });
});
