import { matchKey, type MatchKey } from '@/browser/match-key';
import { tabAddress, type BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';

import type { TitleWindowRow } from './title-rows';
import type { TabId } from './window-tabs';

/** The titles the phone last saw, by match key, for one Host: see PageTitle. */
export type PageTitles = ReadonlyMap<MatchKey, string>;

/**
 * A page open on this phone: a Phone Tab, and the Mac's Browser Tab of the
 * same Window when it is the same page (ADR 0068).
 */
export interface PhonePage {
  phone: PhoneTab;
  /** What the row calls it: see pageTitle. */
  title: string;
  /** The Mac's Tab that is this page too; non-null is "also opened on Mac". */
  mac: BrowserTab | null;
}

/** A Browser Tab of the Mac that is not open on the phone. */
export interface MacPage {
  tab: BrowserTab;
  title: string;
  /** Every Tab of the Window with this page, which Close closes. Empty when the Host takes no edits of its Tabs. */
  ids: readonly TabId[];
}

/** The two groups of pages of the Title Sheet, each in the order its rows show. */
export interface WindowPages {
  phone: PhonePage[];
  mac: MacPage[];
}

/**
 * Whether a Mac Tab and a Phone Tab are one page: the Tab matches the link
 * that opened the Phone Tab, or the page it shows now, after redirects.
 */
function samePage(tab: BrowserTab, phone: PhoneTab): boolean {
  const key = matchKey(tab.url);
  return key === matchKey(phone.url) || key === matchKey(phone.page);
}

/**
 * A row's name: the title the phone saw (the record's, else the memory's), else
 * the Mac's title, else the address without its scheme.
 */
function pageTitle(url: string, phoneTitle: string, remembered: readonly (string | undefined)[], macTitle: string): string {
  return [phoneTitle, ...remembered, macTitle].map((title) => title?.trim()).find((title) => title) ?? url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
}

/** The Phone Tabs of one Window, in the order they opened, each with the Mac Tab that is the same page. */
export function phonePages(macTabs: readonly BrowserTab[], phoneTabs: readonly PhoneTab[], titles: PageTitles): PhonePage[] {
  return phoneTabs.map((phone) => {
    const mac = macTabs.find((tab) => samePage(tab, phone)) ?? null;
    return { phone, mac, title: pageTitle(phone.url, phone.title, [titles.get(matchKey(phone.page)), titles.get(matchKey(phone.url))], mac?.title ?? '') };
  });
}

/**
 * The Mac's Browser Tabs of one Window that no Phone Tab of it is, in the
 * Browser's order. Tabs with one match key are one row.
 */
export function macPages(macTabs: readonly BrowserTab[], phoneTabs: readonly PhoneTab[], titles: PageTitles): MacPage[] {
  const seen = new Set<MatchKey>();
  return macTabs.flatMap((tab) => {
    const key = matchKey(tab.url);
    if (seen.has(key) || phoneTabs.some((phone) => samePage(tab, phone))) return [];
    seen.add(key);
    const ids = macTabs.flatMap((other) => (other.id !== undefined && matchKey(other.url) === key ? [other.id] : []));
    return [{ tab, title: pageTitle(tab.url, '', [titles.get(key)], tab.title), ids }];
  });
}

/**
 * What the Title Sheet lists under its Windows. Phone tabs are the pages of
 * every Window the list shows, the Window on screen first and then the others in
 * the list's order. Opened on Mac is the Mac's other Tabs of the Window on
 * screen only. `macTabs` is the Tabs the Host pushed or the phone read, by
 * Window id; a Window with none there has no page "also opened on Mac".
 */
export function sheetPages(
  windows: readonly TitleWindowRow[],
  macTabs: ReadonlyMap<string, readonly BrowserTab[]>,
  phoneTabs: readonly PhoneTab[],
  titles: PageTitles,
): WindowPages {
  const ordered = [...windows.filter((window) => window.current), ...windows.filter((window) => !window.current)];
  const phone = ordered.flatMap((window) =>
    phonePages(macTabs.get(window.id) ?? [], phoneTabs.filter((tab) => tab.window === window.id), titles));
  const onScreen = windows.find((window) => window.current);
  const mac = onScreen
    ? macPages(macTabs.get(onScreen.id) ?? [], phoneTabs.filter((tab) => tab.window === onScreen.id), titles)
    : [];
  return { phone, mac };
}

/** A Phone tabs row's second line: its Window when it is not the one on screen, the address, and where else it is open. */
export function phoneDetail(page: PhonePage, elsewhere: TitleWindowRow | null): string {
  return [
    ...(elsewhere ? [`Window ${elsewhere.index} ${elsewhere.name}`] : []),
    tabAddress(page.phone),
    ...(page.mac ? ['also opened on Mac'] : []),
  ].join(' · ');
}

/** What VoiceOver says about a Phone tabs row, which the Opened on Mac rows do not have. */
export function phoneValue(page: PhonePage): string {
  return page.mac ? 'on this phone, also opened on Mac' : 'on this phone';
}

/**
 * What a pick of a page opens: a Phone Tab of `window`, which the Web View shows
 * at `at` when the page was open before. A Mac page opens as a tap on its link
 * does, so every page on the phone is a Phone Tab (ADR 0068).
 */
export interface TabToOpen {
  url: string;
  window: string;
  title: string;
  at?: Pick<PhoneTab, 'page' | 'scrollY'>;
}

export function openPhonePage({ phone, title }: PhonePage): TabToOpen {
  return { url: phone.url, window: phone.window, title, at: phone };
}

export function openMacPage({ tab, title }: MacPage, window: string): TabToOpen {
  return { url: tab.url, window, title };
}
