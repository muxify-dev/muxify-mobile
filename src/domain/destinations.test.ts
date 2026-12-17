import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';
import type { Pane } from '@/tmux/tmux-client';

import { destinationRows, listedWindows, MAC_ROWS, pickMacPages, type DestinationInput } from './destinations';
import type { TitleRow, TitleWindowRow } from './title-rows';
import { macPages, phonePages } from './window-pages';

const win = (over: Partial<TitleWindowRow>): TitleWindowRow => ({
  kind: 'window', id: '@1', index: 1, name: 'editor', program: null, mark: null, current: false, ...over,
});
const pane = (index: number, active = false): Pane => ({
  index, id: `%${index}`, command: index === 0 ? 'nvim' : 'zsh', active, path: '/gs/server',
  left: 0, top: 0, width: 80, height: 24,
} as Pane);
const tab = (id: string): BrowserTab => ({ url: `https://${id}.example.ts.net`, title: id, active: false });
const phoneTab = (url: string, window = '@1'): PhoneTab => ({
  hostId: 'h', owner: { kind: 'topic', topicId: 't' }, window, url, page: url, title: '', scrollY: 0, at: '',
});
/** The pages of a Window with a Phone Tab for each of these. */
const pagesOf = (...tabs: BrowserTab[]) => phonePages([], tabs.map((tab) => phoneTab(tab.url)), new Map());
// The example tree of the proposal: Topic “Fix reward drop bug in GS”.
const topicRows: TitleRow[] = [
  { kind: 'session', name: 'gs-server', current: true, windows: [
    win({ id: '@1', index: 1, name: 'editor', program: 'nvim', current: true }),
    win({ id: '@2', index: 2, name: 'tests', program: 'pnpm', mark: 'working' }),
  ] },
  { kind: 'session', name: 'gs-client', current: false, windows: [
    win({ id: '@7', index: 1, name: 'claude', mark: 'unread' }),
  ] },
];

const base: DestinationInput = {
  topic: 'Fix reward drop bug in GS',
  rows: topicRows,
  attachedSession: 'gs-server',
  panes: [pane(0, true), pane(1)],
  pages: new Map([['@1', pagesOf(tab('grafana'), tab('pr-812'))], ['@7', pagesOf(tab('docs'))]]),
  mac: null,
  onScreen: { kind: 'pane' },
};

const keys = (input: DestinationInput) => destinationRows(input).map((row) => row.key);
/** The keys of the rows marked as on screen. */
const here = (input: DestinationInput) => destinationRows(input).filter((row) => 'here' in row && row.here).map((row) => row.key);

describe('destinationRows', () => {
  it('lists the Topic, its Sessions and Windows, the Panes of the Window on screen, each Window’s Phone Tabs, and All tabs last', () => {
    expect(keys(base)).toEqual([
      'topic',
      'session:gs-server',
      'window:gs-server:@1', 'pane:%0', 'pane:%1', 'tab:@1:https://grafana.example.ts.net', 'tab:@1:https://pr-812.example.ts.net',
      'window:gs-server:@2',
      'session:gs-client',
      'window:gs-client:@7', 'tab:@7:https://docs.example.ts.net',
      'all-tabs',
    ]);
  });

  it('gives a Window with one Pane no Pane rows', () => {
    expect(keys({ ...base, panes: [pane(0, true)] })).not.toContain('pane:%0');
  });

  it('lists the attached Session’s Windows under it when the Attach holds no Topic', () => {
    const rows = destinationRows({
      ...base, topic: null, rows: [win({ id: '@1', current: true }), win({ id: '@2', index: 2 })], pages: new Map(),
      panes: [],
    });
    expect(rows.map((row) => row.key)).toEqual(['window:gs-server:@1', 'window:gs-server:@2', 'all-tabs']);
    expect(rows[1]).toMatchObject({ kind: 'window', session: 'gs-server' });
  });

  it('carries the Window and Session a Tab belongs to, so a pick can go there first', () => {
    const docs = destinationRows(base).find((row) => row.key === 'tab:@7:https://docs.example.ts.net');
    expect(docs).toMatchObject({ kind: 'tab', session: 'gs-client', window: { id: '@7', index: 1 } });
  });
});

/** The Mac Tabs of a Window: `active` marks the one the Browser shows. */
const macOf = (names: string[], active?: string) =>
  macPages(names.map((name) => ({ ...tab(name), active: name === active })), [], new Map());
const withMac = (names: string[], active?: string): DestinationInput => ({ ...base, mac: { window: '@1', pages: macOf(names, active) } });

describe('the Mac rows', () => {
  it('are none, and All tabs hides none, when the Window has no Mac Tab or the Host pushed none', () => {
    expect(keys(base).slice(-1)).toEqual(['all-tabs']);
    expect(destinationRows(withMac([])).at(-1)).toEqual({ kind: 'all-tabs', key: 'all-tabs', hidden: 0 });
  });

  it('sit right above All tabs, in the Browser’s order', () => {
    expect(keys(withMac(['a', 'b'])).slice(-3)).toEqual(['mac:@1:https://a.example.ts.net', 'mac:@1:https://b.example.ts.net', 'all-tabs']);
  });

  it('put the Tab the Browser shows first', () => {
    expect(keys(withMac(['a', 'b', 'c'], 'c')).slice(-3, -1)).toEqual(['mac:@1:https://c.example.ts.net', 'mac:@1:https://a.example.ts.net']);
  });

  it(`keep ${MAC_ROWS} at most, and All tabs counts the rest`, () => {
    const rows = destinationRows(withMac(['a', 'b', 'c', 'd']));
    expect(rows.filter((row) => row.kind === 'mac')).toHaveLength(MAC_ROWS);
    expect(rows.at(-1)).toMatchObject({ kind: 'all-tabs', hidden: 2 });
    expect(pickMacPages(macOf(['a', 'b', 'c']))).toMatchObject({ hidden: 1 });
  });

  it('name the Window and are never on screen', () => {
    const rows = destinationRows({ ...withMac(['a']), panes: [pane(0, true)], onScreen: { kind: 'tab', url: 'https://a.example.ts.net' } });
    expect(rows.find((row) => row.kind === 'mac')).toMatchObject({ window: '@1' });
    expect(rows.filter((row) => row.kind === 'mac' && 'here' in row)).toEqual([]);
    expect(here({ ...withMac(['a']), panes: [pane(0, true)], onScreen: { kind: 'tab', url: 'https://a.example.ts.net' } })).toEqual([]);
  });
});

describe('the row on screen', () => {
  it('is the active Pane on the Terminal Screen, when the Panes are listed', () => {
    expect(here(base)).toEqual(['pane:%0']);
  });

  it('is the Window on the Terminal Screen, when the Window has one Pane', () => {
    expect(here({ ...base, panes: [pane(0, true)] })).toEqual(['window:gs-server:@1']);
  });

  it('is the shown Tab on the Web View, and no Pane or Window', () => {
    expect(here({ ...base, onScreen: { kind: 'tab', url: 'https://pr-812.example.ts.net' } })).toEqual(['tab:@1:https://pr-812.example.ts.net']);
    expect(here({ ...base, panes: [pane(0, true)], onScreen: { kind: 'tab', url: 'https://pr-812.example.ts.net' } }))
      .toEqual(['tab:@1:https://pr-812.example.ts.net']);
  });

  it('is not a Tab of another Window with the same URL', () => {
    const pages = new Map([['@1', pagesOf(tab('grafana'))], ['@7', pagesOf(tab('pr-812'))]]);
    expect(here({ ...base, pages, onScreen: { kind: 'tab', url: 'https://pr-812.example.ts.net' } })).toEqual([]);
  });

  it('is no row on the Web View while the shown Tab is not listed', () => {
    expect(here({ ...base, pages: new Map(), onScreen: { kind: 'tab', url: 'https://pr-812.example.ts.net' } })).toEqual([]);
  });

  it('is the Phone Tab on the Web View, among the Window’s Phone Tabs', () => {
    const phone = phoneTab('http://127.0.0.1:3000/');
    const pages = new Map([['@1', phonePages([], [phone, phoneTab(tab('grafana').url)], new Map())]]);
    const input = { ...base, pages, onScreen: { kind: 'tab' as const, url: phone.url } };
    expect(destinationRows(input).filter((row) => row.kind === 'tab').map((row) => row.key)).toEqual([
      'tab:@1:http://127.0.0.1:3000/', 'tab:@1:https://grafana.example.ts.net',
    ]);
    expect(here(input)).toEqual(['tab:@1:http://127.0.0.1:3000/']);
  });

  it('keeps the key of a Tab when the Tabs before it change', () => {
    const before = destinationRows(base).find((row) => row.key.endsWith('pr-812.example.ts.net'))?.key;
    const after = destinationRows({ ...base, pages: new Map([['@1', pagesOf(tab('new'), tab('grafana'), tab('pr-812'))]]) })
      .find((row) => row.key.endsWith('pr-812.example.ts.net'))?.key;
    expect(after).toBe(before);
  });
});

describe('listedWindows', () => {
  it('names every Window the drawer lists, of every Session', () => {
    expect(listedWindows(topicRows)).toEqual(['@1', '@2', '@7']);
    expect(listedWindows([win({ id: '@3' })])).toEqual(['@3']);
  });
});
