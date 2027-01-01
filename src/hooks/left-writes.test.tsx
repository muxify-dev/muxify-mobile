import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { HostWriteWords } from '@/domain/host-write';
import type { ScreenNotice } from '@/domain/screen-notice';

import { fromClosure } from '@/test-support/run-ask';

import { resetLeftWrites, useLeftWriteNotices } from './left-writes';
import { usePendingAction, type PendingRun, type Shown } from './use-pending-action';

jest.mock('@/tmux/ssh-connection', () => ({ appConnections: () => ({}) }));

/**
 * D2 B and N2: a sheet can be left while its write runs. The write goes on, and when the sheet is gone its end
 * comes to the screen under it as an Event, in the write's own words.
 */
const WORDS: HostWriteWords = {
  host: 'Dev Host',
  sending: 'Renaming scratch',
  mayHaveHappened: 'The Session may have its new name.',
  done: 'Renamed to api',
  failed: 'Could not rename',
};
const shown = (again?: () => void, words: HostWriteWords | null = WORDS): Shown => ({ placeholder: { kind: 'row', row: 'sheet', doing: 'Saving' }, words: words ?? undefined, again });

/** The sheet and the screen under it, mounted apart: the sheet's run ends after the sheet is gone. */
function mount() {
  let sheet!: ReturnType<typeof usePendingAction<string>>;
  let under: ScreenNotice[] = [];
  const Sheet = () => { sheet = usePendingAction<string>('one', 'one-at-a-time'); return null; };
  const Under = () => { under = useLeftWriteNotices(); return null; };
  let sheetTree!: ReactTestRenderer;
  let underTree!: ReactTestRenderer;
  act(() => { underTree = create(<Under />); sheetTree = create(<Sheet />); });
  return {
    start: (run: (run: PendingRun) => Promise<string>, how: Shown) => act(() => { void sheet.start(fromClosure(run), how); }),
    leave: () => act(() => sheetTree.unmount()),
    notices: () => under,
    close: () => act(() => underTree.unmount()),
  };
}

/** A run that the test ends by hand, as the Host would. */
function gate() {
  let settle!: (end: (run: PendingRun) => string) => void;
  const done = new Promise<(run: PendingRun) => string>((resolve) => { settle = resolve; });
  const end = (how: (run: PendingRun) => string) => act(async () => { settle(how); await Promise.resolve(); await Promise.resolve(); });
  return {
    run: async (run: PendingRun) => (await done)(run),
    answer: () => end(() => 'ok'),
    refuses: (reason: string) => end((run) => run.refuse(reason)),
    unsure: (reason: string) => end((run) => run.unsure(reason)),
  };
}

beforeEach(() => resetLeftWrites());

describe('the end of a write whose sheet was closed', () => {
  it('says what the write did, in its own words', async () => {
    const view = mount();
    const g = gate();
    view.start(g.run, shown());
    view.leave();
    expect(view.notices()).toEqual([]);
    await g.answer();
    expect(view.notices()).toHaveLength(1);
    expect(view.notices()[0]).toMatchObject({ kind: 'event', title: 'Renamed to api', done: true });
  });

  it('says why the Host refused, with Edit again that opens the sheet with the values', async () => {
    const view = mount();
    const g = gate();
    const again = jest.fn();
    view.start(g.run, shown(again));
    view.leave();
    await g.refuses('The name is taken.');
    const [event] = view.notices();
    expect(event).toMatchObject({ kind: 'event', title: 'Could not rename', reason: 'The name is taken.', done: false });
    const [edit] = event!.kind === 'event' && event.close.actions ? event.close.actions : [];
    expect(edit).toMatchObject({ label: 'Edit again' });
    act(() => edit!.onPress());
    expect(again).toHaveBeenCalledTimes(1);
    expect(view.notices()).toEqual([]);
  });

  it('says that a write in doubt may have happened, and offers no second send', async () => {
    const view = mount();
    const g = gate();
    view.start(g.run, shown(jest.fn()));
    view.leave();
    await g.unsure('The Host did not answer in time.');
    expect(view.notices()[0]).toMatchObject({ kind: 'event', title: 'The Host did not answer in time. The Session may have its new name.' });
    expect(view.notices()[0]).toMatchObject({ done: false, close: { by: 'x', actions: [] } });
  });

  it('says nothing for a write with no words, and nothing for a sheet that is still open', async () => {
    const view = mount();
    const quiet = gate();
    view.start(quiet.run, shown(undefined, null));
    view.leave();
    await quiet.answer();
    expect(view.notices()).toEqual([]);

    const open = mount();
    const g = gate();
    open.start(g.run, shown());
    await g.answer();
    expect(open.notices()).toEqual([]);
  });

  it('closes with the cross', async () => {
    const view = mount();
    const g = gate();
    view.start(g.run, shown());
    view.leave();
    await g.answer();
    const [event] = view.notices();
    act(() => { if (event?.kind === 'event' && event.close.by === 'x') event.close.onClose(); });
    expect(view.notices()).toEqual([]);
  });
});
