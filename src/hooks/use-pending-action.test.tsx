import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PendingAction, Policy } from '@/domain/pending-action';
import { WriteOutcomeUnknown } from '@/topics/request';

import { usePendingAction, type PendingRun, type UsePendingAction } from './use-pending-action';

/**
 * R7: a Pending Action always ends, and its end shows. Each Policy meets each way out of a Pending Action, on a
 * fake clock. The Host door's Deadline comes later (PR 4): a write past it is in doubt, and the run that throws
 * `WriteOutcomeUnknown` is what the door will give, so that is how the Deadline is modelled here.
 */
const SHOWN = { placeholder: { kind: 'row', row: 'a', doing: 'Saving' } } as const;
const POLICIES: readonly Policy[] = ['one-at-a-time', 'newest-wins'];

let clock = 0;
const now = () => clock;

function mount(policy: Policy) {
  let api!: UsePendingAction<string>;
  const Probe = () => {
    api = usePendingAction<string>('target', policy, now);
    return null;
  };
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<Probe />); });
  return { get: () => api, state: (): PendingAction<string> => api.state, unmount: () => act(() => tree.unmount()) };
}

/** A run that the test ends by hand, so the clock and the ends are the test's. */
function gate() {
  let settle!: (end: () => string) => void;
  const done = new Promise<() => string>((resolve) => { settle = resolve; });
  const run = async (_run: PendingRun) => (await done)();
  return {
    run,
    // After an unmount there is no tree to act on, so a late answer goes in as it is.
    late: (text: string) => settle(() => text),
    answer: (text: string) => act(async () => { settle(() => text); }),
    throws: (error: unknown) => act(async () => { settle(() => { throw error; }); }),
  };
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => { clock = 1_000; });

describe.each(POLICIES)('a Pending Action under %s', (policy) => {
  it('shows pending in the frame of its start, with its Placeholder', () => {
    const view = mount(policy);
    act(() => { void view.get().start(gate().run, SHOWN); });
    expect(view.state()).toMatchObject({ kind: 'pending', target: 'target', placeholder: SHOWN.placeholder, since: 1_000 });
  });

  it('ends done with the answer', async () => {
    const view = mount(policy);
    const g = gate();
    act(() => { void view.get().start(g.run, SHOWN); });
    await g.answer('renamed');
    await flush();
    expect(view.state()).toEqual({ kind: 'done', answer: 'renamed' });
  });

  it('ends failed when the Host refuses, with its time, and a retry starts it again', async () => {
    const view = mount(policy);
    const first = gate();
    act(() => { void view.get().start(async (run) => { await first.run(run); return run.refuse('The name is taken.', { name: 'taken' }); }, SHOWN); });
    clock = 4_000;
    await first.answer('x');
    await flush();
    expect(view.state()).toEqual({ kind: 'failed', reason: 'The name is taken.', fields: { name: 'taken' }, endedAt: 4_000 });
    act(() => { void view.get().retry(); });
    expect(view.state().kind).toBe('pending');
    await flush();
  });

  it('ends unsure when a write passes its Deadline (a write in doubt), and a check settles it', async () => {
    const view = mount(policy);
    const g = gate();
    act(() => { void view.get().start(async (run) => { run.step('sending'); return g.run(run); }, SHOWN); });
    await g.throws(new WriteOutcomeUnknown(true, new Error('no answer in 20 s')));
    await flush();
    expect(view.state().kind).toBe('unsure');
    const checking = gate();
    act(() => { void view.get().check(checking.run); });
    expect(view.state()).toMatchObject({ kind: 'pending', step: 'checking' });
    await checking.answer('there');
    await flush();
    // A check that finds the write there closes the action: the sheet's own Event shows it done.
    expect(view.state()).toEqual({ kind: 'idle' });
  });

  it('ends failed on a break before a command left, and unsure on a break after', async () => {
    const view = mount(policy);
    const before = gate();
    act(() => { void view.get().start(before.run, SHOWN); });
    await before.throws(new Error('connection lost'));
    await flush();
    expect(view.state().kind).toBe('failed');

    act(() => { view.get().dismiss(); });
    const after = gate();
    act(() => { void view.get().start(async (run) => { run.step('sending'); return after.run(run); }, SHOWN); });
    await after.throws(new Error('connection lost'));
    await flush();
    expect(view.state().kind).toBe('unsure');
  });

  it('ends failed when its Target is gone, and the reason shows', async () => {
    const view = mount(policy);
    act(() => { void view.get().start(async (run) => run.refuse('This Session is gone.'), SHOWN); });
    await flush();
    expect(view.state()).toMatchObject({ kind: 'failed', reason: 'This Session is gone.' });
  });

  it('lets the screen leave: the run ends and changes nothing after the unmount', async () => {
    const view = mount(policy);
    const g = gate();
    let result: unknown = 'not yet';
    act(() => { void view.get().start(g.run, SHOWN).then((value) => { result = value; }); });
    view.unmount();
    g.late('late');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result).toBeUndefined();
  });
});

describe('what a second start does while the first is pending', () => {
  it('one-at-a-time turns it away, and the first ends as it was', async () => {
    const view = mount('one-at-a-time');
    const first = gate();
    const second = jest.fn(async () => 'second');
    act(() => { void view.get().start(first.run, SHOWN); });
    expect(view.get().busy()).toBe(true);
    act(() => { void view.get().start(second, SHOWN); });
    expect(second).not.toHaveBeenCalled();
    await first.answer('first');
    await flush();
    expect(view.state()).toEqual({ kind: 'done', answer: 'first' });
  });

  it('one-at-a-time keeps an unsure end, and turns a new start away until it is checked', async () => {
    const view = mount('one-at-a-time');
    const first = gate();
    act(() => { void view.get().start(async (run) => { run.step('sending'); return first.run(run); }, SHOWN); });
    await first.throws(new WriteOutcomeUnknown(false, new Error('no answer')));
    await flush();
    const second = jest.fn(async () => 'second');
    act(() => { void view.get().start(second, SHOWN); });
    expect(second).not.toHaveBeenCalled();
    expect(view.state().kind).toBe('unsure');
  });

  it('newest-wins replaces it, and only the newest end shows', async () => {
    const view = mount('newest-wins');
    const first = gate();
    const second = gate();
    act(() => { void view.get().start(first.run, SHOWN); });
    clock = 2_000;
    act(() => { void view.get().start(second.run, SHOWN); });
    expect(view.state()).toMatchObject({ kind: 'pending', since: 2_000 });
    await first.throws(new Error('cancelled'));
    await flush();
    expect(view.state()).toMatchObject({ kind: 'pending', since: 2_000 });
    await second.answer('second');
    await flush();
    expect(view.state()).toEqual({ kind: 'done', answer: 'second' });
  });
});
