import { matchKey } from '@/browser/match-key';
import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';

import type { TitleWindowRow } from './title-rows';
import { canClose, openRow, sheetTabs, tabDetail, tabRows, type PageTitles } from './window-pages';
import type { TabId } from './window-tabs';

const NOWHERE: PageTitles = new Map();
/** A Tab of a Host that takes edits. */
const shared = (name: string, over: Partial<BrowserTab> = {}): BrowserTab =>
  ({ id: name as TabId, url: `https://${name}.example.com/`, title: name, active: false, ...over });
/** A Tab of a Host with an older Muxify CLI. */
const listed = (name: string, url = `https://${name}.example.com/`): BrowserTab => ({ url, title: name, active: false });
const phone = (url: string, over: Partial<PhoneTab> = {}): PhoneTab => ({
  id: null, hostId: 'h', owner: { kind: 'topic', topicId: 't' }, window: '@1', url, page: url, title: '', scrollY: 0, at: '2026-12-05T10:00:00.000Z', ...over,
});
const win = (id: string, index: number, current: boolean): TitleWindowRow => ({
  kind: 'window', id, index, name: id === '@1' ? 'editor' : 'tests', program: null, mark: null, current,
});
const rows = (tabs: BrowserTab[] | null, phones: PhoneTab[], titles = NOWHERE) => tabRows('@1', tabs, phones, titles);
const said = (tabs: BrowserTab[] | null, phones: PhoneTab[]) => rows(tabs, phones).map((row) => [row.title, row.phone !== null]);

describe('the Tabs of a Window', () => {
  it('keep the Browser’s order, with the loaded ones in their places and the phone’s own pages last', () => {
    expect(said([shared('a'), shared('b')], [phone('http://dev/'), phone('https://b.example.com/', { id: 'b' as TabId })]))
      .toEqual([['a', false], ['b', true], ['dev/', true]]);
  });

  it('are two rows for two Tabs with one address, and one row on a Host whose Tabs have no ids', () => {
    expect(rows([shared('a'), shared('copy', { url: 'https://a.example.com' })], [])).toHaveLength(2);
    expect(rows([listed('a'), listed('copy', 'https://a.example.com')], [])).toHaveLength(1);
  });

  it('match a page of the phone by the link that opened it, or by the page it shows now', () => {
    const redirected = phone('https://login.example.com/', { page: 'HTTPS://App.Example.com/home/#top' });
    expect(said([listed('app', 'https://app.example.com/home')], [redirected])).toEqual([['app', true]]);
    expect(said([listed('login', 'https://LOGIN.example.com#x')], [redirected])).toEqual([['login', true]]);
  });

  it('leave out a page whose Tab is closed, and keep it while the phone does not know the Tabs', () => {
    const gone = phone('https://a.example.com/', { id: 'a' as TabId });
    expect(rows([], [gone])).toEqual([]);
    expect(rows(null, [gone])).toHaveLength(1);
  });

  it('have the title that the Window has, then what the phone remembers, then the address', () => {
    const remembered: PageTitles = new Map([[matchKey('https://a.example.com/'), 'Remembered']]);
    expect(rows([shared('a', { title: 'New' })], [], remembered)[0]!.title).toBe('New');
    expect(rows([shared('a', { title: '' })], [], remembered)[0]!.title).toBe('Remembered');
    expect(rows([shared('a', { title: '' })], [])[0]!.title).toBe('a.example.com/');
  });

  it('have the phone’s title first on a Host that takes no edits', () => {
    expect(rows([listed('a')], [phone('https://a.example.com/', { title: 'Seen' })])[0]!.title).toBe('Seen');
    expect(rows([listed('a')], [phone('https://a.example.com/')])[0]!.title).toBe('a');
  });

  it('can be closed when the Host takes edits, or when the page is on the phone', () => {
    expect([...rows([shared('a'), listed('old')], [phone('http://dev/')])].map(canClose)).toEqual([true, false, true]);
  });
});

describe('the Tabs of the Title Sheet', () => {
  const windows = [win('@2', 2, false), win('@1', 1, true)];
  const tabs = new Map([['@1', [shared('a')]], ['@2', [shared('b'), shared('c')]]]);

  it('are all those of the Window on screen, then the loaded ones of the others, which name their Window', () => {
    const list = sheetTabs(windows, tabs, [phone('https://c.example.com/', { window: '@2', id: 'c' as TabId })], NOWHERE);
    expect(list.map((row) => row.title)).toEqual(['a', 'c']);
    expect(tabDetail(list[0]!, null)).toBe('a.example.com');
    expect(tabDetail(list[1]!, windows[0]!)).toBe('Window 2 tests · c.example.com · on this phone');
  });
});

describe('what a pick opens', () => {
  it('is the Tab’s page when the phone does not have it', () => {
    expect(openRow(rows([shared('a')], [])[0]!)).toEqual({ tab: 'a', url: 'https://a.example.com/', window: '@1', title: 'a' });
  });

  it('is the page and the scroll where the phone left it', () => {
    const left = phone('http://dev/', { page: 'http://dev/docs', scrollY: 9 });
    expect(openRow(rows([], [left])[0]!)).toMatchObject({ tab: null, url: 'http://dev/', at: { page: 'http://dev/docs', scrollY: 9 } });
  });

  it('is the Tab’s new page when another client moved it', () => {
    const left = phone('https://a.example.com/', { id: 'a' as TabId, scrollY: 9 });
    expect(openRow(rows([shared('a', { url: 'https://a.example.com/new' })], [left])[0]!))
      .toMatchObject({ tab: 'a', url: left.url, at: { page: 'https://a.example.com/new', scrollY: 0 } });
  });
});
