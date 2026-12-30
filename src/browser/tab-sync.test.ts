import type { TabId } from '@/domain/window-tabs';
import { placeOwner, samePhoneTab, type PhoneTab, type PhoneTabKey } from '@/storage/records';

import { createLivePages, phoneTabKey } from './live-pages';
import { createTabEdits } from './tab-edits';
import { createTabSync, type TabRefusal, type PushedTabs } from './tab-sync';
import type { BrowserTab } from './tabs';

jest.mock('@osuki-dev/react-native-ssh', () => ({ connect: jest.fn() }));

const LINK = 'https://docs.test/';
const T1 = 't1' as TabId;
const T2 = 't2' as TabId;
const OPENED = '2026-12-28T10:00:00.000Z';
const phoneTab = (over: Partial<PhoneTab> = {}): PhoneTab => ({
  id: null, hostId: 'h', owner: placeOwner('topic', 'main'), window: '@1', url: LINK, page: LINK, title: 'Docs', scrollY: 0, at: OPENED, ...over,
});
const tab = (id: TabId, url = LINK, title = 'Docs'): BrowserTab => ({ id, url, title, active: false });
const toClose = (id: TabId | null, phone: PhoneTab | null, window = '@1') => ({ window, id, phone, title: 'Docs' });
const settled = async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); };

/** A phone with these records, and a Host that pushed these Tabs of Window @1. */
function setUp(records: PhoneTab[], host: { tabs: BrowserTab[]; takesEdits?: boolean; reopens?: boolean }) {
  let now = Date.parse(OPENED) + 1000;
  const timers = new Set<{ at: number; run: () => void }>();
  const clock = {
    now: () => now,
    after: (ms: number, run: () => void) => { const timer = { at: now + ms, run }; timers.add(timer); return timer; },
    cancel: (timer: unknown) => { timers.delete(timer as never); },
  };
  const pass = (ms: number) => {
    now += ms;
    for (const timer of [...timers]) if (timer.at <= now) { timers.delete(timer); timer.run(); }
  };
  let list = { tabs: host.tabs, revision: 1, at: now };
  const push = (...tabs: BrowserTab[]) => { list = { tabs, revision: list.revision + 1, at: now }; sync.compare('h'); };

  let kept = records;
  const store = {
    pageRecords: () => ({ phoneTabs: kept }) as never,
    identifyPhoneTab: async (key: PhoneTabKey, id: TabId) => {
      kept = kept.filter((each) => each.id !== id).map((each) => (samePhoneTab(each, key) ? { ...each, id } : each));
    },
    rememberPhoneTab: async (record: PhoneTab) => { kept = [...kept, record]; },
    forgetPhoneTab: async (key: PhoneTabKey) => { kept = kept.filter((each) => !samePhoneTab(each, key)); },
  };

  const sends: { window: string; edit: Record<string, unknown>; resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  const edits = createTabEdits((window, edit) => new Promise((resolve, reject) => { sends.push({ window, edit: edit as never, resolve, reject }); }), clock);
  const pages = createLivePages(clock);
  const shown = new Map<number, { page: string; title: string; failed: boolean }>();
  const sync = createTabSync({
    pages, store, clock,
    shows: (id) => shown.get(id) ?? { page: LINK, title: '', failed: false },
    edits: () => edits,
    reopens: () => host.reopens !== false,
    pushed: (): PushedTabs | null => (host.takesEdits === false ? null
      : { at: list.at, windows: new Map([['@1', { kind: 'pushed', revision: list.revision, tabs: list.tabs }]]) }),
  });
  /** The Host takes the open edit `index`, as the Tab `id`. */
  const opened = async (index: number, id: TabId) => {
    const asked = (sends[index]!.edit.open as { tabs: { id: string }[] }).tabs[0]!.id;
    list = { ...list, revision: list.revision + 1 };
    sends[index]!.resolve({ edited_tabs: { opened: { [asked]: id }, windows: { '@1': { revision: list.revision, tabs: [{ id, url: LINK, title: 'Docs' }] } } } });
    await settled();
  };
  const load = (record: PhoneTab) => {
    const { id, hostId, owner, window, url } = record;
    return pages.open({ tab: id, hostId, owner, window, url }, { page: record.page, scrollY: 0 });
  };
  return { sync, pages, sends, pass, push, opened, load, shown, records: () => kept, kinds: () => sends.map((send) => Object.keys(send.edit)[0]) };
}

describe('a page that the phone opened', () => {
  it('becomes a Tab of its Window one time, and keeps its loaded page', async () => {
    const phone = setUp([phoneTab()], { tabs: [] });
    const page = phone.load(phoneTab());
    phone.sync.compare('h');
    phone.sync.compare('h');
    expect(phone.sends.map((send) => send.edit)).toEqual([{ open: { tabs: [expect.objectContaining({ url: LINK })] } }]);
    await phone.opened(0, T1);
    expect(phone.records()).toEqual([phoneTab({ id: T1 })]);
    expect(phone.pages.all()).toEqual([{ ...page, tab: T1 }]);
  });

  it('opens with the page it shows now, after a redirect', () => {
    const phone = setUp([phoneTab({ page: 'https://docs.test/home', title: 'Home' })], { tabs: [] });
    phone.sync.compare('h');
    expect(phone.sends[0]!.edit).toEqual({ open: { tabs: [expect.objectContaining({ url: 'https://docs.test/home', title: 'Home' })] } });
  });

  it('uses the Tab that the Window has with that address, and sends nothing', async () => {
    const phone = setUp([phoneTab()], { tabs: [tab(T1)] });
    phone.sync.compare('h');
    await settled();
    expect(phone.sends).toEqual([]);
    expect(phone.records()).toEqual([phoneTab({ id: T1 })]);
  });

  it('stays the phone’s own on a Host that takes no edits', () => {
    const phone = setUp([phoneTab()], { tabs: [], takesEdits: false });
    phone.sync.compare('h');
    expect(phone.sends).toEqual([]);
    expect(phone.records()).toEqual([phoneTab()]);
  });

  it('stays open when the Host refuses it, says the reason, and is not sent again', async () => {
    const phone = setUp([phoneTab()], { tabs: [] });
    const page = phone.load(phoneTab());
    const refusals: TabRefusal[] = [];
    phone.sync.onRefusal((refusal) => refusals.push(refusal));
    phone.sync.compare('h');
    phone.sends[0]!.reject(new Error('The Window has too many Tabs.'));
    await settled();
    phone.sync.compare('h');
    expect(refusals).toEqual([{ hostId: 'h', title: `Could not share ${LINK}`, reason: 'The Window has too many Tabs. The page stays on this phone.' }]);
    expect(phone.sends).toHaveLength(1);
    expect(phone.pages.all()).toEqual([page]);
  });
});

describe('a close', () => {
  it('keeps the form on screen after a remote close and releases it on leaving', async () => {
    const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1)] });
    const page = phone.load(phoneTab({ id: T1 }));
    const leave = phone.pages.show(page.id);
    phone.push();
    await settled();
    expect(phone.records()).toEqual([]);
    expect(phone.pages.all()).toEqual([{ ...page, closedOnHost: true }]);
    expect(phone.sends).toEqual([]);
    leave();
    expect(phone.pages.all()).toEqual([]);
  });

  it('opens the current address once without replacing the visible page', async () => {
    const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1)] });
    const page = phone.load(phoneTab({ id: T1 }));
    const leave = phone.pages.show(page.id);
    phone.shown.set(page.id, { page: LINK + 'form', title: 'Form', failed: false });
    phone.push();
    const first = phone.sync.openAgain(page.id);
    void phone.sync.openAgain(page.id);
    expect(phone.kinds()).toEqual(['open']);
    expect(phone.sends[0]!.edit).toMatchObject({ open: { tabs: [{ url: LINK + 'form' }] } });
    await phone.opened(0, T2);
    await first;
    leave();
    expect(phone.pages.all()).toEqual([{ ...page, tab: T2 }]);
    expect(phone.records()).toMatchObject([{ id: T2, page: LINK + 'form' }]);
  });

  it('keeps a closed page after a refused Open again', async () => {
    const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1)] });
    const page = phone.load(phoneTab({ id: T1 }));
    phone.pages.show(page.id);
    phone.push();
    const opening = phone.sync.openAgain(page.id);
    phone.sends[0]!.reject(new Error('Window gone'));
    await expect(opening).rejects.toThrow('Window gone');
    expect(phone.pages.all()).toEqual([{ ...page, closedOnHost: true }]);
    expect(phone.records()).toEqual([]);
  });

  it('on another client closes the page and forgets it', async () => {
    const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1)] });
    phone.load(phoneTab({ id: T1 }));
    phone.sync.compare('h');
    expect(phone.pages.all()).toHaveLength(1);
    phone.push();
    await settled();
    expect(phone.pages.all()).toEqual([]);
    expect(phone.records()).toEqual([]);
    expect(phone.sends).toEqual([]);
  });

  it('is not read from a push that is older than the Tab', async () => {
    const phone = setUp([phoneTab()], { tabs: [] });
    phone.sync.compare('h');
    phone.pass(500);
    await phone.opened(0, T1);
    phone.pass(10_000);
    phone.sync.compare('h');
    expect(phone.records()).toEqual([phoneTab({ id: T1 })]);
  });

  it('on the phone closes the Tab on the Host', async () => {
    const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1)] });
    phone.load(phoneTab({ id: T1 }));
    phone.sync.close('h', [toClose(T1, phoneTab({ id: T1 }))]);
    await settled();
    expect(phone.pages.all()).toEqual([]);
    expect(phone.records()).toEqual([]);
    expect(phone.sends.map((send) => send.edit)).toEqual([{ close: expect.objectContaining({ tabs: [T1] }) }]);
  });

  it('while the Host has not answered the open closes the Tab that the Host gives', async () => {
    const phone = setUp([phoneTab()], { tabs: [] });
    phone.sync.compare('h');
    phone.sync.close('h', [toClose(null, phoneTab())]);
    await settled();
    await phone.opened(0, T2);
    expect(phone.kinds()).toEqual(['open', 'close', 'close']);
    expect(phone.sends[2]!.edit).toEqual({ close: expect.objectContaining({ tabs: [T2] }) });
    expect(phone.records()).toEqual([]);
  });
});

it('says the reason when the Host refuses a close', async () => {
  const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1)] });
  const refusals: TabRefusal[] = [];
  phone.sync.onRefusal((refusal) => refusals.push(refusal));
  phone.sync.close('h', [toClose(T1, phoneTab({ id: T1 }))]);
  phone.sends[0]!.reject(new Error('The Window is gone.'));
  await settled();
  expect(refusals).toEqual([{ hostId: 'h', title: 'Could not close Docs', reason: 'The Window is gone.' }]);
});

describe('a close of many Tabs', () => {
  const entryOf = (edit: Record<string, unknown>) => (edit.close as { entry: string }).entry;

  it('is one edit for each Window, and its Undo brings back every one', async () => {
    const phone = setUp([phoneTab({ id: T1 })], { tabs: [tab(T1), tab(T2)] });
    const undo = phone.sync.close('h', [toClose(T1, phoneTab({ id: T1 })), toClose(T2, null), toClose('t3' as TabId, null, '@2')]);
    await settled();
    expect(phone.sends.map(({ window, edit }) => [window, (edit.close as { tabs: TabId[] }).tabs])).toEqual([['@1', [T1, T2]], ['@2', ['t3']]]);
    expect(phone.records()).toEqual([]);
    undo!();
    expect(phone.sends.slice(2).map(({ window, edit }) => [window, edit])).toEqual([
      ['@1', { reopen: { entry: entryOf(phone.sends[0]!.edit) } }],
      ['@2', { reopen: { entry: entryOf(phone.sends[1]!.edit) } }],
    ]);
  });

  it('has no Undo on a Host that cannot bring Tabs back', () => {
    const phone = setUp([], { tabs: [tab(T1)], reopens: false });
    expect(phone.sync.close('h', [toClose(T1, null)])).toBeNull();
  });

  it('brings back a page that only the phone had', async () => {
    const phone = setUp([phoneTab()], { tabs: [], takesEdits: false, reopens: false });
    const undo = phone.sync.close('h', [toClose(null, phoneTab())]);
    await settled();
    expect(phone.records()).toEqual([]);
    undo!();
    await settled();
    expect(phone.records()).toEqual([phoneTab()]);
    expect(phone.sends).toEqual([]);
  });

  it('keeps the Tab that the Host gives for an open when the Undo came first', async () => {
    const phone = setUp([phoneTab()], { tabs: [] });
    phone.sync.compare('h');
    phone.sync.close('h', [toClose(null, phoneTab())])!();
    await phone.opened(0, T2);
    expect(phone.kinds()).toEqual(['open', 'close', 'reopen']);
  });

  it('says the reason when the Host refuses the Undo', async () => {
    const phone = setUp([], { tabs: [tab(T1), tab(T2)] });
    const refusals: TabRefusal[] = [];
    phone.sync.onRefusal((refusal) => refusals.push(refusal));
    phone.sync.close('h', [toClose(T1, null), toClose(T2, null)])!();
    phone.sends[1]!.reject(new Error('The Window is gone.'));
    await settled();
    expect(refusals).toEqual([{ hostId: 'h', title: 'Could not bring back 2 Tabs', reason: 'The Window is gone.' }]);
  });
});

describe('a loaded page', () => {
  const record = phoneTab({ id: T1 });

  it('moves the Tab once, 300 ms after the last of its redirects', () => {
    const phone = setUp([record], { tabs: [tab(T1)] });
    const { id } = phone.load(record);
    for (const page of ['https://docs.test/a', 'https://docs.test/b']) {
      phone.shown.set(id, { page, title: 'B', failed: false });
      phone.sync.moved(id);
    }
    phone.pass(299);
    expect(phone.sends).toEqual([]);
    phone.pass(1);
    expect(phone.sends.map((send) => send.edit)).toEqual([{ navigate: expect.objectContaining({ tab: T1, url: 'https://docs.test/b', title: 'B' }) }]);
  });

  it('gives the Tab its new title', () => {
    const phone = setUp([record], { tabs: [tab(T1, LINK, '')] });
    const { id } = phone.load(record);
    phone.shown.set(id, { page: LINK, title: 'New', failed: false });
    phone.sync.moved(id);
    phone.pass(300);
    expect(phone.sends.map((send) => send.edit)).toEqual([{ retitle: expect.objectContaining({ tab: T1, title: 'New' }) }]);
  });

  it('stays where it is when another client moves the Tab, and does not move it back', () => {
    const phone = setUp([record], { tabs: [tab(T1)] });
    const page = phone.load(record);
    phone.sync.compare('h');
    phone.push(tab(T1, 'https://docs.test/other'));
    expect(phone.sends).toEqual([]);
    expect(phone.pages.all()[0]).toMatchObject({ id: page.id, start: page.start });
  });

  it('loads the new address of the Tab when it did not load', () => {
    const phone = setUp([record], { tabs: [tab(T1)] });
    const { id } = phone.load(record);
    phone.shown.set(id, { page: LINK, title: '', failed: true });
    phone.sync.compare('h');
    phone.push(tab(T1, 'http://dev.tail0000.ts.net:3000/'));
    expect(phone.pages.all()[0]!.start.page).toBe('http://dev.tail0000.ts.net:3000/');
    expect(phone.sends).toEqual([]);
  });

  it('is one page when two Phone Tabs become one Tab', async () => {
    const older = phoneTab({ id: T1, owner: placeOwner('other', 'main') });
    const phone = setUp([older, phoneTab()], { tabs: [tab(T1)] });
    phone.load(older);
    const newer = phone.load(phoneTab());
    phone.sync.compare('h');
    await settled();
    expect(phone.pages.all().map(phoneTabKey)).toEqual([{ ...phoneTabKey(newer), id: T1 }]);
    expect(phone.records()).toEqual([phoneTab({ id: T1 })]);
  });
});
