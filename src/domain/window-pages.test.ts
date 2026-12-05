import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';

import { pageDetail, pageMarks, pageName, windowPages } from './window-pages';

const mac = (name: string): BrowserTab => ({ url: `https://${name}.example.com/`, title: name, active: false });
const phone = (url: string): PhoneTab => ({
  hostId: 'h', owner: { kind: 'topic', topicId: 't' }, window: '@1', url, page: url, scrollY: 0, at: '2026-12-05T10:00:00.000Z',
});
const urls = (pages: ReturnType<typeof windowPages>) => pages.map((page) => page.tab.url);
const NONE = new Set<string>();

describe('windowPages', () => {
  it('lists the pages open on the phone first, then the Mac Tabs that are not', () => {
    const pages = windowPages([mac('a'), mac('b'), mac('c')], [phone('http://127.0.0.1:3000/')], new Set([mac('c').url]));
    expect(urls(pages)).toEqual(['http://127.0.0.1:3000/', mac('c').url, mac('a').url, mac('b').url]);
    expect(pages.map((page) => page.onPhone)).toEqual([true, true, false, false]);
  });

  it('keeps the Phone Tabs in the order they opened, ahead of the Mac Tabs that have a Live Page', () => {
    const pages = windowPages([mac('a')], [phone('http://x/1'), phone('http://x/2')], new Set([mac('a').url]));
    expect(urls(pages)).toEqual(['http://x/1', 'http://x/2', mac('a').url]);
  });

  it('is one row, the phone one and also on the Mac, for a Phone Tab whose URL is a Mac Tab', () => {
    const pages = windowPages([mac('a'), mac('b')], [phone(mac('a').url)], NONE);
    expect(urls(pages)).toEqual([mac('a').url, mac('b').url]);
    expect(pages[0]).toMatchObject({ phone: expect.anything(), onPhone: true, alsoOnMac: true, tab: { title: 'a' } });
    expect(pages[1]).toMatchObject({ phone: null, onPhone: false, alsoOnMac: false });
  });

  it('moves a Mac Tab with a Live Page up, as also on the Mac, and back down when the page is closed', () => {
    const open = windowPages([mac('a'), mac('b')], [], new Set([mac('b').url]));
    expect(urls(open)).toEqual([mac('b').url, mac('a').url]);
    expect(open[0]).toMatchObject({ phone: null, onPhone: true, alsoOnMac: true });
    expect(urls(windowPages([mac('a'), mac('b')], [], NONE))).toEqual([mac('a').url, mac('b').url]);
  });

  it('gives a Phone Tab that the Mac does not have no title, and no mark of the Mac', () => {
    const [page] = windowPages([], [phone('http://x/')], NONE);
    expect(page).toMatchObject({ tab: { title: '' }, alsoOnMac: false });
    expect(pageMarks(page!)).toEqual(['on this phone']);
    expect(pageName(page!)).toBe('📱 http://x/');
    expect(pageDetail(page!)).toBe('x');
  });

  it('lists a URL that two Mac Tabs share once', () => {
    expect(urls(windowPages([mac('a'), { ...mac('copy'), url: mac('a').url }], [], NONE))).toEqual([mac('a').url]);
  });

  it('marks a Mac Tab that is not on the phone with nothing', () => {
    const [page] = windowPages([mac('a')], [], NONE);
    expect(pageMarks(page!)).toEqual([]);
    expect(pageName(page!)).toBe('a');
    expect(pageDetail(page!)).toBe('a.example.com');
  });

  it('says on this phone and also on the Mac for an opened Mac Tab', () => {
    const [page] = windowPages([mac('a')], [], new Set([mac('a').url]));
    expect(pageMarks(page!)).toEqual(['on this phone', 'also on the Mac']);
    expect(pageDetail(page!)).toBe('a.example.com · also on the Mac');
  });
});
