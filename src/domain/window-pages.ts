import { matchKey, type MatchKey } from '@/browser/match-key';
import { isPageOf, tabAddress, type BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';

import type { TitleWindowRow } from './title-rows';
import type { TabId } from './window-tabs';

/** The titles the phone last saw, by match key, for one Host: see PageTitle. */
export type PageTitles = ReadonlyMap<MatchKey, string>;

/** One Browser Tab of a Window, as the Title Sheet and the Edge Drawer list it (ADR 0107). */
export interface TabRow {
  /** Its own among the rows of a Host. */
  key: string;
  window: string;
  /** The Window's Tab, or null for a page that only the phone has. */
  tab: BrowserTab | null;
  /** The page that the phone loaded for it, or null. */
  phone: PhoneTab | null;
  title: string;
  address: string;
}

/** Whether the row has a Close: the Host takes edits of its Tabs, or the page is the phone's own. */
export function canClose(row: TabRow): boolean {
  return row.phone !== null || row.tab?.id !== undefined;
}

/** Another client moved the Tab since the phone kept its page. */
function moved(tab: BrowserTab | null, phone: PhoneTab): boolean {
  return tab?.id !== undefined && phone.id !== null && matchKey(tab.url) !== matchKey(phone.page);
}

function rowOf(window: string, tab: BrowserTab | null, phone: PhoneTab | null, titles: PageTitles): TabRow {
  const url = tab?.id !== undefined || phone === null ? tab!.url : phone.url;
  const seen = phone && !moved(tab, phone) ? [phone.title, titles.get(matchKey(phone.page))] : [];
  const remembered = [...seen, titles.get(matchKey(url))];
  // Every client writes a Tab's title, so it is the newest one. A Host that takes no edits has only the Mac's.
  const names = tab?.id === undefined ? [...remembered, tab?.title] : [tab.title, ...remembered];
  return {
    key: `${window}:${tab?.id ?? url}`,
    window,
    tab,
    phone,
    title: names.map((title) => title?.trim()).find((title) => title) ?? url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''),
    address: tabAddress({ url }),
  };
}

/**
 * The Tabs of one Window in the Browser's order, then the pages that only the
 * phone has, in the order they opened. `tabs` is null while the phone does not
 * know the Window's Tabs. Tabs with no id and one match key are one row.
 */
export function tabRows(window: string, tabs: readonly BrowserTab[] | null, phoneTabs: readonly PhoneTab[], titles: PageTitles): TabRow[] {
  const left = phoneTabs.filter((phone) => phone.window === window);
  const seen = new Set<MatchKey>();
  const take = (index: number) => (index < 0 ? null : left.splice(index, 1)[0]!);
  const shared = (tabs ?? []).flatMap((tab) => {
    const key = matchKey(tab.url);
    if (tab.id === undefined && seen.has(key)) return [];
    seen.add(key);
    const known = left.findIndex((phone) => phone.id !== null && phone.id === tab.id);
    return [rowOf(window, tab, take(known >= 0 ? known : left.findIndex((phone) => phone.id === null && isPageOf(tab, phone))), titles)];
  });
  // A page whose Tab the Window has no more is closed, and its record is on its way out.
  const own = left.filter((phone) => phone.id === null || tabs === null);
  return [...shared, ...own.map((phone) => rowOf(window, null, phone, titles))];
}

/**
 * What the Title Sheet lists under its Windows: every Tab of the Window on
 * screen, and then the Tabs of the other Windows that are loaded on the phone,
 * in the list's order.
 */
export function sheetTabs(
  windows: readonly TitleWindowRow[],
  tabs: ReadonlyMap<string, readonly BrowserTab[] | null>,
  phoneTabs: readonly PhoneTab[],
  titles: PageTitles,
): TabRow[] {
  const rows = (window: TitleWindowRow) => tabRows(window.id, tabs.get(window.id) ?? null, phoneTabs, titles);
  return [
    ...windows.filter((window) => window.current).flatMap(rows),
    ...windows.filter((window) => !window.current).flatMap((window) => rows(window).filter((row) => row.phone !== null)),
  ];
}

/** A row's second line: its Window when it is not the one on screen, the address, and whether the phone has it loaded. */
export function tabDetail(row: TabRow, elsewhere: TitleWindowRow | null): string {
  return [
    ...(elsewhere ? [`Window ${elsewhere.index} ${elsewhere.name}`] : []),
    row.address,
    ...(row.phone ? [ON_PHONE] : []),
  ].join(' · ');
}

/** What VoiceOver says about a Tab that is loaded on the phone. */
export const ON_PHONE = 'on this phone';

/** What a pick of a Tab opens: its page in the Web View, at `at` when the phone had it before. */
export interface TabToOpen {
  tab: TabId | null;
  url: string;
  window: string;
  title: string;
  at?: Pick<PhoneTab, 'page' | 'scrollY'>;
}

export function openRow({ tab, phone, window, title }: TabRow): TabToOpen {
  const id = tab?.id ?? phone?.id ?? null;
  if (!phone) return { tab: id, url: tab!.url, window, title };
  // A page that is still loaded stays as it is; else the phone goes where the Tab is now.
  return { tab: id, url: phone.url, window, title, at: moved(tab, phone) ? { page: tab!.url, scrollY: 0 } : phone };
}
