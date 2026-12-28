import type { BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';
import type { Pane } from '@/tmux/tmux-client';

import { destinationRows, listedWindows, OTHER_ROWS, type DestinationInput } from './destinations';
import type { TitleRow, TitleWindowRow } from './title-rows';
import { tabRows } from './window-pages';

const win = (over: Partial<TitleWindowRow>): TitleWindowRow => ({
  kind: 'window', id: '@1', index: 1, name: 'editor', program: null, mark: null, current: false, ...over,
});
const pane = (index: number, active = false): Pane => ({
  index, id: `%${index}`, command: index === 0 ? 'nvim' : 'zsh', active, path: '/gs/server',
  left: 0, top: 0, width: 80, height: 24,
} as Pane);
const tab = (id: string): BrowserTab => ({ url: `https://${id}.example.ts.net`, title: id, active: false });
const phoneTab = (url: string, window = '@1'): PhoneTab => ({
  id: null, hostId: 'h', owner: { kind: 'topic', topicId: 't' }, window, url, page: url, title: '', scrollY: 0, at: '',
});
/** The rows of a Window that has these Tabs, `loaded` of them on the phone. */
const rowsOf = (window: string, loaded: string[], others: BrowserTab[] = []) =>
  tabRows(window, others, loaded.map((name) => phoneTab(tab(name).url, window)), new Map());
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
  tabs: new Map([['@1', rowsOf('@1', ['grafana', 'pr-812'])], ['@7', rowsOf('@7', ['docs'])]]),
  onScreen: { kind: 'pane' },
};

const keys = (input: DestinationInput) => destinationRows(input).map((row) => row.key);
/** The keys of the rows marked as on screen. */
const here = (input: DestinationInput) => destinationRows(input).filter((row) => 'here' in row && row.here).map((row) => row.key);

describe('destinationRows', () => {
  it('lists the Topic, its Sessions and Windows, the Panes of the Window on screen, the Tabs of each Window that are on the phone, and All tabs last', () => {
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
      ...base, topic: null, rows: [win({ id: '@1', current: true }), win({ id: '@2', index: 2 })], tabs: new Map(),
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

/** The Window on screen has these Tabs too, none of them on the phone; the Browser shows `active`. */
const withOthers = (names: string[], active?: string): DestinationInput =>
  ({ ...base, tabs: new Map([['@1', rowsOf('@1', [], names.map((name) => ({ ...tab(name), active: name === active })))]]) });

describe('the Tabs that are not on the phone', () => {
  it('are none, and All tabs hides none, when every Tab is on the phone', () => {
    expect(destinationRows(base).filter((row) => row.kind === 'other')).toEqual([]);
    expect(destinationRows(base).at(-1)).toEqual({ kind: 'all-tabs', key: 'all-tabs', hidden: 0 });
  });

  it('sit right above All tabs, in the Browser’s order', () => {
    expect(keys(withOthers(['a', 'b'])).slice(-3)).toEqual(['other:@1:https://a.example.ts.net', 'other:@1:https://b.example.ts.net', 'all-tabs']);
  });

  it('put the Tab the Browser shows first', () => {
    expect(keys(withOthers(['a', 'b', 'c'], 'c')).slice(-3, -1)).toEqual(['other:@1:https://c.example.ts.net', 'other:@1:https://a.example.ts.net']);
  });

  it(`are ${OTHER_ROWS} at most, and All tabs counts the rest`, () => {
    const rows = destinationRows(withOthers(['a', 'b', 'c', 'd']));
    expect(rows.filter((row) => row.kind === 'other')).toHaveLength(OTHER_ROWS);
    expect(rows.at(-1)).toMatchObject({ kind: 'all-tabs', hidden: 2 });
  });

  it('are those of the Window on screen only', () => {
    const elsewhere = new Map([['@7', rowsOf('@7', [], [tab('a')])]]);
    expect(destinationRows({ ...base, tabs: elsewhere }).filter((row) => row.kind === 'other')).toEqual([]);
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
    const tabs = new Map([['@1', rowsOf('@1', ['grafana'])], ['@7', rowsOf('@7', ['pr-812'])]]);
    expect(here({ ...base, tabs, onScreen: { kind: 'tab', url: 'https://pr-812.example.ts.net' } })).toEqual([]);
  });

  it('is no row on the Web View while the shown Tab is not listed', () => {
    expect(here({ ...base, tabs: new Map(), onScreen: { kind: 'tab', url: 'https://pr-812.example.ts.net' } })).toEqual([]);
  });

  it('is the Phone Tab on the Web View, among the Window’s Phone Tabs', () => {
    const phone = phoneTab('http://127.0.0.1:3000/');
    const tabs = new Map([['@1', tabRows('@1', [], [phone, phoneTab(tab('grafana').url)], new Map())]]);
    const input = { ...base, tabs, onScreen: { kind: 'tab' as const, url: phone.url } };
    expect(destinationRows(input).filter((row) => row.kind === 'tab').map((row) => row.key)).toEqual([
      'tab:@1:http://127.0.0.1:3000/', 'tab:@1:https://grafana.example.ts.net',
    ]);
    expect(here(input)).toEqual(['tab:@1:http://127.0.0.1:3000/']);
  });

  it('keeps the key of a Tab when the Tabs before it change', () => {
    const before = destinationRows(base).find((row) => row.key.endsWith('pr-812.example.ts.net'))?.key;
    const after = destinationRows({ ...base, tabs: new Map([['@1', rowsOf('@1', ['new', 'grafana', 'pr-812'])]]) })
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
