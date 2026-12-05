import { isWebLink, parseBrowserTabs, parsePushedTabs, pushedReachableTabs, pushedTabsByWindow, reachability, reachableTabs, tabAddress, tabLabel, tabRestoreOf } from './tabs';
import type { BrowserTabs } from './tabs';

const TAB = { url: 'http://mac.tail1234.ts.net:3000/', title: 'Dev server', active: true };

describe('parsing the Tabs of a Browser', () => {
  it('gives each Tab in the order the Browser has them', () => {
    const other = { url: 'https://example.com/', title: '', active: false };

    expect(parseBrowserTabs([TAB, other])).toEqual([TAB, other]);
  });

  it('leaves out the id that an older answer gives each Tab', () => {
    expect(parseBrowserTabs([{ ...TAB, id: 'A1' }])).toEqual([TAB]);
  });

  it('gives no Tabs for a Window with no Browser', () => {
    expect(parseBrowserTabs([])).toEqual([]);
  });

  it('says where the answer is wrong', () => {
    expect(() => parseBrowserTabs({ tabs: [] })).toThrow('tabs: expected an array');
    expect(() => parseBrowserTabs([{ ...TAB, url: 3 }])).toThrow('tabs[0].url: expected a string');
  });
});

describe('whether the phone can reach a Tab', () => {
  it.each([
    'http://mac.tail1234.ts.net:3000/',
    'https://MAC.tail1234.ts.net',
    'http://mac.tail1234.ts.net./path?q=1',
    'http://user@mac.tail1234.ts.net:8081/',
    'http://100.64.0.1/',
    'http://100.107.141.5:8080/index.html',
    'https://100.127.255.255',
  ])('%s is on the tailnet', (url) => {
    expect(reachability(url)).toBe('tailnet');
  });

  it.each([
    'https://github.com/',
    'https://GitHub.com/org/repo/pull/1',
    'http://user@github.com/',
    'https://github.com./',
    'https://ts.net/',
    'https://example.com/?next=http://localhost:3000/',
    'https://mac.tail1234.ts.net.example.com/',
    'http://100.64.0.1.example.com/',
    'https://localhost.example.com/',
    'http://8.8.8.8/',
    'http://100.63.255.255/',
    'http://100.128.0.1/',
    'http://172.15.0.1/',
    'http://172.32.0.1/',
    'http://192.169.0.1/',
  ])('%s is public', (url) => {
    expect(reachability(url)).toBe('public');
  });

  it.each([
    'http://localhost:3000/',
    'http://LOCALHOST:3000/',
    'http://localhost.:3000/',
    'http://app.localhost:3000/',
    'http://devbox:3000',
    'http://mac.local:8080/',
    'http://db.internal/',
    'http://router.home.arpa/',
    'http://127.0.0.1:3000/',
    'http://127.1.2.3/',
    'http://0.0.0.0:8000/',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.1.10:8080/',
    'http://169.254.1.1/',
    'http://[::1]:3000/',
    'http://[fd7a:115c:a1e0::1]/',
  ])('%s is local to the Host', (url) => {
    expect(reachability(url)).toBe('hostLocal');
  });

  it.each([
    'about:blank',
    'file:///100.64.0.1/index.html',
    'chrome://settings',
    'ftp://github.com/',
    'http://100.64.0/',
    'http://100.64.0.999/',
    'http:///path',
    '',
  ])('%s is not a web page', (url) => {
    expect(reachability(url)).toBe('notWeb');
  });

  it('keeps the Tabs the phone can reach, in the order they came in', () => {
    const tabs = [
      { ...TAB, url: 'http://localhost:3000/' },
      TAB,
      { ...TAB, url: 'https://github.com/' },
      { ...TAB, url: 'about:blank' },
      { ...TAB, url: 'http://100.100.1.2:5173/' },
    ];

    expect(reachableTabs(tabs).map((tab) => tab.url)).toEqual([TAB.url, 'https://github.com/', 'http://100.100.1.2:5173/']);
  });
});

describe('the Tabs a Host Server pushes with a Window', () => {
  it('has Tabs when the key is there, and none when its list is empty', () => {
    expect(parsePushedTabs([TAB], 'w.browser_tabs')).toEqual({ kind: 'pushed', tabs: [TAB] });
    expect(parsePushedTabs([], 'w.browser_tabs')).toEqual({ kind: 'pushed', tabs: [] });
  });

  it('is unknown when the key is missing, which is not the same as no Tabs', () => {
    expect(parsePushedTabs(undefined, 'w.browser_tabs')).toEqual({ kind: 'unknown' });
  });

  it('says where the key is wrong', () => {
    expect(() => parsePushedTabs({}, 'w.browser_tabs')).toThrow('w.browser_tabs: expected an array');
    expect(() => parsePushedTabs([{ url: 3 }], 'w.browser_tabs')).toThrow('w.browser_tabs[0].url: expected a string');
  });

  const pushedWindow = (id: string, browserTabs: BrowserTabs) => ({ id, browserTabs });

  it('gives the reachable Tabs of a Window that has them pushed, and null for one that has not', () => {
    const local = { ...TAB, url: 'http://localhost:3000/' };
    const map = new Map<string, BrowserTabs>([
      ['@1', { kind: 'pushed', tabs: [local, TAB] }], ['@2', { kind: 'pushed', tabs: [] }], ['@3', { kind: 'unknown' }],
    ]);

    expect(pushedReachableTabs(map, '@1')).toEqual([TAB]);
    expect(pushedReachableTabs(map, '@2')).toEqual([]);
    expect(pushedReachableTabs(map, '@3')).toBeNull();
    expect(pushedReachableTabs(map, '@4')).toBeNull();
  });

  it('takes a Window of the Topic over the same Window of the Listing', () => {
    const listing = { sessions: [{ windows: [pushedWindow('@1', { kind: 'pushed', tabs: [] }), pushedWindow('@2', { kind: 'unknown' })] }, { windows: null }] };
    const topic = { sessions: [{ windows: [pushedWindow('@1', { kind: 'pushed', tabs: [TAB] })] }] };

    expect(pushedTabsByWindow(listing, topic)).toEqual(new Map([
      ['@1', { kind: 'pushed', tabs: [TAB] }], ['@2', { kind: 'unknown' }],
    ]));
    expect(pushedTabsByWindow(null, null).size).toBe(0);
  });
});

describe('what a row says about a Tab', () => {
  it('is the title, and the host and port under it', () => {
    expect(tabLabel(TAB)).toBe('Dev server');
    expect(tabAddress(TAB)).toBe('mac.tail1234.ts.net:3000');
  });

  it('is the address for a page with no title yet', () => {
    expect(tabLabel({ ...TAB, title: ' ' })).toBe(TAB.url);
  });
});

describe('reopening a Topic with a Browser Tab on top', () => {
  const url = 'http://100.64.0.1:3000/';
  const tab = (at: string) => ({ id: at, url: at, title: '', active: false });

  it('shows the Tab while the Host lists it', () => {
    expect(tabRestoreOf({ kind: 'listed', tabs: [tab('https://github.com/'), tab(url)] }, { url })).toEqual({ kind: 'show', unread: null });
  });

  it('goes to the Pane when the Host lists the Tab no more', () => {
    expect(tabRestoreOf({ kind: 'listed', tabs: [tab('https://github.com/')] }, { url })).toEqual({ kind: 'gone' });
  });

  it('shows the Tab when the Tabs could not be read', () => {
    expect(tabRestoreOf({ kind: 'failed', error: 'no Browser' }, { url })).toEqual({ kind: 'show', unread: 'no Browser' });
  });

  it('keeps a Phone Tab, which the Host never lists', () => {
    const phone = { url: 'http://localhost:3000/', window: '@3' };
    expect(tabRestoreOf({ kind: 'listed', tabs: [tab(url)] }, phone)).toEqual({ kind: 'show', unread: null });
    expect(tabRestoreOf({ kind: 'failed', error: 'no Browser' }, phone)).toEqual({ kind: 'show', unread: null });
  });
});

describe('a link that a tap opens on the phone', () => {
  it('is any http or https URL, whatever the host', () => {
    for (const url of ['https://github.com/a', 'http://localhost:3000/', 'HTTP://192.168.1.4/x', 'http://[::1]:80/', ' https://a.dev/ '])
      expect(isWebLink(url)).toBe(true);
  });

  it('is not a file link, a bare path or another scheme', () => {
    for (const url of ['file:///tmp/a.txt', '/tmp/a.txt', 'mailto:a@b.dev', 'ssh://host/', 'httpx://a.dev/', ''])
      expect(isWebLink(url)).toBe(false);
  });
});
