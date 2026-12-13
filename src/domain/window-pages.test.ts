import { matchKey } from '@/browser/match-key';
import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';

import type { TitleWindowRow } from './title-rows';
import { openMacPage, openPhonePage, phoneDetail, phoneValue, sheetPages, type PageTitles } from './window-pages';

const mac = (name: string, url = `https://${name}.example.com/`): BrowserTab => ({ url, title: name, active: false });
const phone = (url: string, over: Partial<PhoneTab> = {}): PhoneTab => ({
  hostId: 'h', owner: { kind: 'topic', topicId: 't' }, window: '@1', url, page: url, title: '', scrollY: 0, at: '2026-12-05T10:00:00.000Z', ...over,
});
const win = (id: string, index: number, current: boolean): TitleWindowRow => ({
  kind: 'window', id, index, name: id === '@1' ? 'editor' : 'tests', program: null, mark: null, current,
});
const WINDOWS = [win('@1', 1, true), win('@2', 2, false)];
const NO_TITLES: PageTitles = new Map();
const pages = (macTabs: Record<string, BrowserTab[]>, phoneTabs: PhoneTab[], titles: PageTitles = NO_TITLES, windows = WINDOWS) =>
  sheetPages(windows, new Map(Object.entries(macTabs)), phoneTabs, titles);

describe('sheetPages', () => {
  it('puts a Phone Tab with no Mac Tab under Phone tabs, and a Mac Tab with no Phone Tab under Opened on Mac', () => {
    const { phone: onPhone, mac: onMac } = pages({ '@1': [mac('a')] }, [phone('http://127.0.0.1:3000/')]);
    expect(onPhone.map((page) => page.phone.url)).toEqual(['http://127.0.0.1:3000/']);
    expect(onMac.map((page) => page.tab.url)).toEqual(['https://a.example.com/']);
  });

  it('shows a Mac Tab that a Phone Tab opened once, under Phone tabs and also opened on Mac', () => {
    const result = pages({ '@1': [mac('a'), mac('b')] }, [phone(mac('a').url)]);
    expect(result.phone).toHaveLength(1);
    expect(result.phone[0]).toMatchObject({ title: 'a', mac: { url: mac('a').url } });
    expect(result.mac.map((page) => page.tab.url)).toEqual([mac('b').url]);
  });

  it('matches a Mac Tab to the link a Phone Tab opened, or to the page it shows now, ignoring a fragment, a slash and case', () => {
    const redirected = phone('https://login.example.com/', { page: 'HTTPS://App.Example.com/home/#top' });
    const result = pages({ '@1': [mac('app', 'https://app.example.com/home'), mac('login', 'https://LOGIN.example.com#x')] }, [redirected]);
    expect(result.phone[0]!.mac?.url).toBe('https://app.example.com/home');
    expect(result.mac).toEqual([]);
  });

  it('lists two Mac Tabs with one match key as one row', () => {
    const result = pages({ '@1': [mac('a'), mac('copy', 'https://a.example.com')] }, []);
    expect(result.mac).toHaveLength(1);
  });

  it('lists the Phone Tabs of the Window on screen first, then those of the others, each in the order they opened', () => {
    const result = pages({}, [phone('http://x/2', { window: '@2' }), phone('http://x/1'), phone('http://x/3')]);
    expect(result.phone.map((page) => page.phone.url)).toEqual(['http://x/1', 'http://x/3', 'http://x/2']);
  });

  it('lists the Mac Tabs of the Window on screen only', () => {
    const result = pages({ '@1': [mac('a')], '@2': [mac('b')] }, []);
    expect(result.mac.map((page) => page.tab.title)).toEqual(['a']);
  });

  it('names a page by the record title, then what the phone remembers, then the Mac title, then the address', () => {
    const remembered: PageTitles = new Map([[matchKey('http://x/'), 'Remembered']]);
    const named = (tab: PhoneTab, titles: PageTitles, macTabs: BrowserTab[] = []) => pages({ '@1': macTabs }, [tab], titles).phone[0]!.title;
    expect(named(phone('http://x/', { title: 'Saved' }), remembered)).toBe('Saved');
    expect(named(phone('http://x/'), remembered, [mac('m', 'http://x/')])).toBe('Remembered');
    expect(named(phone('http://x/'), NO_TITLES, [mac('m', 'http://x/')])).toBe('m');
    expect(named(phone('http://x/'), NO_TITLES)).toBe('x/');
  });

  it('prefers the title of the page shown now over the title of the link', () => {
    const titles: PageTitles = new Map([[matchKey('http://x/'), 'Link'], [matchKey('http://x/docs'), 'Docs']]);
    expect(pages({}, [phone('http://x/', { page: 'http://x/docs' })], titles).phone[0]!.title).toBe('Docs');
  });

  it('names a Mac page from the memory of the phone when it has been open there before', () => {
    const titles: PageTitles = new Map([[matchKey(mac('a').url), 'Seen']]);
    expect(pages({ '@1': [mac('a')] }, [], titles).mac[0]!.title).toBe('Seen');
  });
});

describe('what a row says', () => {
  const [onThisWindow, elsewhere] = [
    pages({ '@1': [mac('a')] }, [phone(mac('a').url)]).phone[0]!,
    pages({}, [phone('http://127.0.0.1:3000/', { window: '@2' })]).phone[0]!,
  ];

  it('gives the address, and where else the page is open', () => {
    expect(phoneDetail(onThisWindow, null)).toBe('a.example.com · also opened on Mac');
    expect(phoneValue(onThisWindow)).toBe('on this phone, also opened on Mac');
  });

  it('names the Window of a page that is in another Window', () => {
    expect(phoneDetail(elsewhere, WINDOWS[1]!)).toBe('Window 2 tests · 127.0.0.1:3000');
    expect(phoneValue(elsewhere)).toBe('on this phone');
  });
});

describe('what a pick opens', () => {
  it('opens a Phone tabs row where it was left, in its own Window', () => {
    const [page] = pages({}, [phone('http://x/', { window: '@2', page: 'http://x/a', scrollY: 9, title: 'X' })]).phone;
    expect(openPhonePage(page!)).toEqual({ url: 'http://x/', window: '@2', title: 'X', at: expect.objectContaining({ page: 'http://x/a', scrollY: 9 }) });
  });

  it('opens an Opened on Mac row as a link, in the Window on screen', () => {
    const [page] = pages({ '@1': [mac('a')] }, []).mac;
    expect(openMacPage(page!, '@1')).toEqual({ url: mac('a').url, window: '@1', title: 'a' });
  });
});
