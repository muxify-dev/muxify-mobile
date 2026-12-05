import { tabAddress, tabLabel, type BrowserTab } from '@/browser/tabs';
import type { PhoneTab } from '@/storage/records';

/**
 * One page that the Edge Drawer and the Title Sheet list under a Window: a
 * Phone Tab, or a Browser Tab of the Mac.
 */
export interface WindowPage {
  /**
   * What the row shows. The Mac's Browser Tab when there is one with the page's
   * URL, so its title shows; else the URL alone, which is all a Phone Tab has.
   */
  tab: BrowserTab;
  /** The Phone Tab, which holds the page and the scroll that it opens at; null for a Mac Browser Tab. */
  phone: PhoneTab | null;
  /** Group 1: the page is loaded on this phone for this Window, as a Phone Tab or as a Mac Tab with a Live Page. */
  onPhone: boolean;
  /** A page on the phone whose URL is also a Browser Tab of the Mac in this Window. */
  alsoOnMac: boolean;
}

/**
 * The pages of one Window, in the order its rows show (ADR 0056).
 *
 * Group 1 is every page open on this phone: the Phone Tabs in the order they
 * opened, then the Mac's Browser Tabs that have a Live Page, in the Browser's
 * order. Group 2 is the Mac's other Browser Tabs. A Phone Tab whose URL is a
 * Mac Tab of the Window is one row, the phone's, marked as also on the Mac, and
 * that Mac Tab has no row of its own. A URL that two Mac Tabs share has one.
 *
 * `liveUrls` is the URLs of the Live Pages that the owner holds of the Window's
 * Mac Tabs. Close Page takes a URL out of it, and the Tab goes back to group 2.
 */
export function windowPages(macTabs: readonly BrowserTab[], phoneTabs: readonly PhoneTab[], liveUrls: ReadonlySet<string>): WindowPage[] {
  const mac = new Map<string, BrowserTab>();
  for (const tab of macTabs) if (!mac.has(tab.url)) mac.set(tab.url, tab);
  const phone = phoneTabs.map((tab): WindowPage => {
    const same = mac.get(tab.url);
    return { tab: same ?? { url: tab.url, title: '', active: false }, phone: tab, onPhone: true, alsoOnMac: same !== undefined };
  });
  const opened = new Set(phoneTabs.map((tab) => tab.url));
  const rest = [...mac.values()].filter((tab) => !opened.has(tab.url));
  const macPage = (tab: BrowserTab, onPhone: boolean): WindowPage => ({ tab, phone: null, onPhone, alsoOnMac: onPhone });
  return [
    ...phone,
    ...rest.filter((tab) => liveUrls.has(tab.url)).map((tab) => macPage(tab, true)),
    ...rest.filter((tab) => !liveUrls.has(tab.url)).map((tab) => macPage(tab, false)),
  ];
}

/** What a row says about the page: where it is open. Empty for a Mac Tab that is not open on the phone. */
export function pageMarks(page: WindowPage): string[] {
  return [...(page.onPhone ? ['on this phone'] : []), ...(page.alsoOnMac ? ['also on the Mac'] : [])];
}

/** A row's name: the page's label, with 📱 when the page is open on the phone. */
export function pageName(page: WindowPage): string {
  return `${page.onPhone ? '📱 ' : ''}${tabLabel(page.tab)}`;
}

/** A row's second line: the address, then "also on the Mac" when it is. */
export function pageDetail(page: WindowPage): string {
  return [tabAddress(page.tab), ...(page.alsoOnMac ? ['also on the Mac'] : [])].join(' · ');
}
