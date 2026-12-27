import { createTestClock } from '@/lib/test-clock';
import type { Attach } from './attach';
import type { AttachHolder } from './attach-holder';
import { createSessionSwitch } from './session-switch';

function scenario() {
  const clock = createTestClock();
  const received: string[] = [];
  let drawn = new Set<string>();
  let name = 'next';
  const next = {
    state: () => ({
      phase: { kind: 'connected' }, typing: { kind: 'open' }, sessionName: name,
      topology: { activePane: { id: '%1' }, panes: [{ id: '%1' }, { id: '%2' }] },
      painted: drawn,
    }),
    view: (pane: string) => ({
      type: (data: Uint8Array) => received.push(pane + String.fromCharCode(...data)),
      press: (press: { key: string }) => received.push(pane + press.key),
    }),
  } as unknown as Attach;
  let current: Attach | null = next;
  const holder = { current: () => current } as AttachHolder;
  const move = createSessionSwitch(holder, clock);
  const token = move.pick();
  const type = () => move.input({ kind: 'bytes', bytes: Uint8Array.of(97, 98) });
  const enter = () => move.input({ kind: 'press', press: { key: 'Enter', ctrl: false, alt: false, shift: false } });
  const confirm = () => move.confirm(token, next, 'next');
  const paint = (...ids: string[]) => { drawn = new Set(ids); move.progress(next); };
  return { move, clock, received, token, type, enter, paint, confirm, next,
    change: (other: Attach | null) => { current = other; },
    rename: () => { name = 'elsewhere'; },
  };
}

describe('a Session switch', () => {
  it('dims until every visible Pane draws, then releases keys in order to the active Pane', () => {
    const s = scenario();
    expect(s.move.claim()).toBe(s.token);
    s.type();
    s.confirm();
    s.paint('%1');
    s.enter();
    expect(s.move.snapshot().phase).toBe('dim');
    expect(s.received).toEqual([]);
    s.paint('%1', '%2');
    expect(s.received).toEqual(['%1ab', '%1Enter']);
    expect(s.move.snapshot().phase).toBe('idle');
    expect(s.clock.pending()).toBe(0);
  });

  it('holds across Hosts with the same Pane number and releases only after the new Surface draws', () => {
    const s = scenario();
    s.change(null);
    s.type();
    s.clock.advance(1000);
    expect(s.move.snapshot().phase).toBe('loading');
    s.paint('%1', '%2');
    expect(s.received).toEqual([]);
    s.change(s.next);
    s.confirm();
    s.paint('%2');
    expect(s.received).toEqual([]);
    s.paint('%1', '%2');
    expect(s.received).toEqual(['%1ab']);
  });

  it('expires the whole batch from the first key and retains only a count', () => {
    const s = scenario();
    s.type();
    s.clock.advance(1999);
    s.enter();
    expect(s.move.snapshot().lost).toBeNull();
    s.clock.advance(1);
    expect(s.move.snapshot().lost).toEqual({ count: 3, at: s.clock.now() });
    s.confirm();
    s.paint('%1', '%2');
    expect(s.received).toEqual([]);
    s.move.dismiss();
    expect(s.move.snapshot().lost).toBeNull();
  });

  it('ignores a stale completion and drops keys for a replaced destination', () => {
    const s = scenario();
    s.type();
    const newer = s.move.pick();
    s.enter();
    s.confirm();
    s.paint('%1', '%2');
    expect(s.received).toEqual([]);
    s.move.confirm(newer, s.next, 'next');
    s.rename();
    s.paint('%1', '%2');
    expect(s.received).toEqual([]);
    expect(s.move.snapshot().lost?.count).toBe(3);
    expect(s.clock.pending()).toBe(0);
  });

  it('discards mouse input and cancels all timers on failure', () => {
    const s = scenario();
    s.move.input({ kind: 'mouse' });
    s.enter();
    s.move.cancel(s.token);
    s.confirm();
    s.paint('%1', '%2');
    expect(s.received).toEqual([]);
    expect(s.move.snapshot().lost?.count).toBe(1);
    expect(s.clock.pending()).toBe(0);
  });
});
