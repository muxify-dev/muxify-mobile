import type { TabId } from '@/domain/window-tabs';
import { HostServerError } from '@/ssh/host-server';

import { createTabEdits, newClosedEntry, tabsWithEdits } from './tab-edits';
import type { BrowserTabs } from './tabs';

jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn() }));

const id = (name: string) => name as TabId;
const tab = (name: string, active = false) => ({ id: id(name), url: `https://${name}.test/`, title: name, active });
const pushed = (revision: number, ...tabs: ReturnType<typeof tab>[]) => new Map<string, BrowserTabs>([['@1', { kind: 'pushed', revision, tabs }]]);
const names = (windows: ReadonlyMap<string, BrowserTabs>) => {
  const list = windows.get('@1');
  return list?.kind === 'pushed' ? list.tabs.map((each) => each.id) : null;
};
const answer = (revision: number, ...tabs: ReturnType<typeof tab>[]) =>
  ({ edited_tabs: { opened: {}, windows: { '@1': { revision, tabs: tabs.map(({ active: _active, ...rest }) => rest) } } } });

function setUp() {
  const timers = new Set<{ ms: number; run: () => void }>();
  const clock = {
    now: () => 0,
    after: (ms: number, run: () => void) => { const timer = { ms, run }; timers.add(timer); return timer; },
    cancel: (timer: unknown) => { timers.delete(timer as never); },
  };
  const sends: { window: string; edit: unknown; resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  const edits = createTabEdits((window, edit) => new Promise((resolve, reject) => { sends.push({ window, edit, resolve, reject }); }), clock);
  const pass = (ms: number) => { for (const timer of [...timers]) if (timer.ms <= ms) { timers.delete(timer); timer.run(); } };
  return { edits, sends, pass };
}

it('takes a closed Tab off the list at once, and sends one edit that names it', () => {
  const { edits, sends } = setUp();
  void edits.close('@1', [id('a')], newClosedEntry());
  expect(names(tabsWithEdits(pushed(1, tab('a', true), tab('b')), edits.state()))).toEqual(['b']);
  expect(sends).toEqual([expect.objectContaining({ window: '@1', edit: { close: { tabs: ['a'], entry: expect.any(String) } } })]);
});

it('keeps the Tab closed when a push from before the edit comes after the answer', async () => {
  const { edits, sends } = setUp();
  const closing = edits.close('@1', [id('a')], newClosedEntry());
  sends[0]!.resolve(answer(2, tab('b')));
  await closing;
  expect(names(tabsWithEdits(pushed(1, tab('a', true), tab('b')), edits.state()))).toEqual(['b']);
});

it('shows what another client did after the edit', async () => {
  const { edits, sends } = setUp();
  const closing = edits.close('@1', [id('a')], newClosedEntry());
  sends[0]!.resolve(answer(2, tab('b')));
  await closing;
  expect(names(tabsWithEdits(pushed(3, tab('b'), tab('c')), edits.state()))).toEqual(['b', 'c']);
});

it('lets the push stand again after 10 s, as for a tmux server that started again', async () => {
  const { edits, sends, pass } = setUp();
  const closing = edits.close('@1', [id('a')], newClosedEntry());
  sends[0]!.resolve(answer(9, tab('b')));
  await closing;
  pass(10_000);
  expect(names(tabsWithEdits(pushed(0, tab('c')), edits.state()))).toEqual(['c']);
});

it('brings the Tab back when the Host refuses, and gives the reason', async () => {
  const { edits, sends } = setUp();
  const closing = edits.close('@1', [id('a')], newClosedEntry());
  sends[0]!.reject(new HostServerError('failed', 'The Window is gone.'));
  await expect(closing).rejects.toThrow('The Window is gone.');
  expect(names(tabsWithEdits(pushed(1, tab('a'), tab('b')), edits.state()))).toEqual(['a', 'b']);
});

it('keeps the answer of one edit when another, sent before it, is refused after it', async () => {
  const { edits, sends } = setUp();
  const refused = edits.close('@2', [id('x')], newClosedEntry()).catch(() => 'refused');
  const closing = edits.close('@1', [id('a')], newClosedEntry());
  sends[1]!.resolve(answer(2, tab('b')));
  await closing;
  sends[0]!.reject(new HostServerError('failed', 'The Window is gone.'));
  await refused;
  expect(names(tabsWithEdits(pushed(1, tab('a'), tab('b')), edits.state()))).toEqual(['b']);
});

it('counts an edit as waiting after a second with no answer', async () => {
  const { edits, sends, pass } = setUp();
  const closing = edits.close('@1', [id('a')], newClosedEntry());
  expect(edits.state().waiting).toBe(0);
  pass(1000);
  expect(edits.state().waiting).toBe(1);
  sends[0]!.resolve(answer(2));
  await closing;
  expect(edits.state().waiting).toBe(0);
});

it('leaves a Window with unknown Tabs unknown', () => {
  const { edits } = setUp();
  void edits.close('@1', [id('a')], newClosedEntry());
  expect(tabsWithEdits(new Map([['@1', { kind: 'unknown' }]]), edits.state()).get('@1')).toEqual({ kind: 'unknown' });
});

it('shows the Tabs of a Close again when its Undo waits behind it', () => {
  const { edits, sends } = setUp();
  const entry = newClosedEntry();
  void edits.close('@1', [id('a'), id('b')], entry);
  void edits.close('@1', [id('c')], newClosedEntry());
  void edits.reopen('@1', entry);
  expect(names(tabsWithEdits(pushed(1, tab('a', true), tab('b'), tab('c')), edits.state()))).toEqual(['a', 'b']);
  expect(sends[2]!.edit).toEqual({ reopen: { entry } });
});
