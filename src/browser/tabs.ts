/**
 * What the Host Server says about one Window's Browser, in a `browser_tabs
 * { window }` answer or pushed with the Window, and which of its Tabs are web pages.
 */

import { tabId, type TabId } from '@/domain/window-tabs';
import type { PhoneTab } from '@/storage/records';
import { array, object, string } from '@/topics/json-shape';

import { matchKey } from './match-key';

/** One Tab of a Window's Browser on the Host, as its Host Server lists it. */
export interface BrowserTab {
  /** None from a Host that does not take edits of its Tabs, so the phone cannot close the Tab. */
  id?: TabId;
  url: string;
  /** Empty until the page has one. */
  title: string;
  /** Whether it is the Tab that the Browser shows. */
  active: boolean;
}

/**
 * One read of a Window's Tabs. A Host in Sessions only and a Host Server
 * that refuses, as for a Window that no longer exists, are each a failed
 * read, and the Title Sheet then lists no Tabs.
 */
export type BrowserTabsRead = { kind: 'listed'; tabs: BrowserTab[] } | { kind: 'failed'; error: string };

/**
 * The Tabs that a Host Server pushed with one Window, in its `snapshot` and
 * `topic` items. `unknown` is a Host CLI that does not push Tabs: the key is
 * missing. It is not a Window with no Tabs, which is `pushed` with no Tabs, so
 * only `unknown` makes the phone read the Tabs with `browser_tabs`. The Host
 * counts each change of the Tabs in `revision`; none is no change yet.
 */
export type BrowserTabs = { kind: 'pushed'; tabs: BrowserTab[]; revision?: number } | { kind: 'unknown' };

export const UNKNOWN_TABS: BrowserTabs = { kind: 'unknown' };

/** Parses the answer once, at the boundary. Throws with the path of the first thing that is wrong. */
export function parseBrowserTabs(json: unknown): BrowserTab[] {
  return parseTabList(json, 'tabs');
}

/** Parses the `browser_tabs` and `tabs_revision` keys of a pushed Window. */
export function parsePushedTabs(value: unknown, at: string, revision?: unknown): BrowserTabs {
  if (value === undefined) return UNKNOWN_TABS;
  // A bad key costs only the Tabs of its Window, which the phone then reads
  // with `browser_tabs`: never the Listing or the Topic around it.
  try {
    const ids = array(value, at).map((tab) => (tab as { id?: unknown } | null)?.id);
    return {
      kind: 'pushed',
      tabs: parseTabList(value, at).map((tab, index) => (typeof ids[index] === 'string' ? { ...tab, id: tabId(ids[index]) } : tab)),
      ...(typeof revision === 'number' ? { revision } : {}),
    };
  } catch {
    return UNKNOWN_TABS;
  }
}

function parseTabList(value: unknown, at: string): BrowserTab[] {
  return array(value, at).map((tab, index) => {
    const where = `${at}[${index}]`;
    const entry = object(tab, where);
    return {
      url: string(entry.url, `${where}.url`),
      title: string(entry.title, `${where}.title`),
      active: entry.active === true,
    };
  });
}

/**
 * Which network a URL's host is on, for the route its page takes. The Web View
 * loads a Host-only address from the Host (ADR 0062), so none of the kinds
 * hides a Tab: it only says where the page loads from.
 *
 * - `tailnet`: a `*.ts.net` name, or an IPv4 address in 100.64.0.0/10.
 * - `public`: any other name with a dot, or a public IPv4 address.
 * - `hostLocal`: an address that on the phone is the phone, or a network the
 *   phone is not on: `localhost`, a name with no dot, a name under a suffix for
 *   local use, a loopback, private or link-local IPv4 address, or an IPv6
 *   address.
 * - `notWeb`: not an http or https URL with a host.
 */
export type Reachability = 'tailnet' | 'public' | 'hostLocal' | 'notWeb';

/** The Tabs that are web pages, in the Browser's order: every http and https Tab, at any address. */
export function webTabs(tabs: BrowserTab[]): BrowserTab[] {
  return tabs.filter((tab) => reachability(tab.url) !== 'notWeb');
}

/**
 * The Tabs of each Window that a Host Server pushed, by Window id: the Topic
 * the Attach holds, over the Listing's Sessions. The Topic is the newer of the
 * two for its own Windows.
 */
export function pushedTabsByWindow(
  listing: { sessions: { windows: { id: string; browserTabs: BrowserTabs }[] | null }[] } | null,
  topic: { sessions: { windows: { id: string; browserTabs: BrowserTabs }[] | null }[] } | null,
): ReadonlyMap<string, BrowserTabs> {
  const byWindow = new Map<string, BrowserTabs>();
  for (const source of [listing, topic]) {
    for (const session of source?.sessions ?? []) {
      for (const window of session.windows ?? []) byWindow.set(window.id, window.browserTabs);
    }
  }
  return byWindow;
}

/** A Window's Tabs that are web pages, when the Host Server pushed them; null when it did not, and a read is needed. */
export function pushedWebTabs(pushed: ReadonlyMap<string, BrowserTabs>, window: string): BrowserTab[] | null {
  const tabs = pushed.get(window);
  return tabs?.kind === 'pushed' ? webTabs(tabs.tabs) : null;
}

export function reachability(url: string): Reachability {
  const host = webHost(url);
  return host === null ? 'notWeb' : hostReachability(host);
}

/**
 * The same rule for a bare host: a name or an IP address, with no scheme, as a
 * proxy request or `webHost` gives it. An IPv6 address, with or without its
 * brackets, is `hostLocal`.
 */
export function hostReachability(bareHost: string): Reachability {
  const host = bareHost.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || host.includes(':')) return 'hostLocal';
  if (/^[\d.]+$/.test(host)) return ipv4Reachability(host);
  if (host.endsWith('.ts.net')) return 'tailnet';
  if (!host.includes('.')) return 'hostLocal';
  if (LOCAL_SUFFIXES.some((suffix) => host.endsWith(`.${suffix}`))) return 'hostLocal';
  return 'public';
}

/** Names that resolve only on the network they are used on (RFC 6761, RFC 6762, RFC 8375, ICANN's `.internal`). */
const LOCAL_SUFFIXES = ['localhost', 'local', 'internal', 'home.arpa'];

/** A host of digits and dots that is not four octets from 0 to 255 is malformed, and the phone does not guess what it means. */
function ipv4Reachability(host: string): Reachability {
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
  if (!octets || octets.some((octet) => octet > 255)) return 'notWeb';
  const [first, second] = octets;
  if (first === 100 && second >= 64 && second <= 127) return 'tailnet';
  const hostLocal =
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 169 && second === 254);
  return hostLocal ? 'hostLocal' : 'public';
}

/** Whether a Tab shows the page of a Phone Tab: the link that opened it, or the page it shows now, after redirects. */
export function isPageOf(tab: Pick<BrowserTab, 'url'>, phone: Pick<PhoneTab, 'url' | 'page'>): boolean {
  const key = matchKey(tab.url);
  return key === matchKey(phone.url) || key === matchKey(phone.page);
}

/** What a row calls a Tab: the page's title, or its address while it has none. */
export function tabLabel(tab: BrowserTab): string {
  return tab.title.trim() || tab.url;
}

/** The host and port of a URL, for a row's second line; the whole URL when it has none. */
export function tabAddress(tab: Pick<BrowserTab, 'url'>): string {
  return /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(tab.url)?.[1] ?? tab.url;
}

/**
 * The host of an http or https URL, in lower case and with no trailing dot, or
 * null. An IPv6 host keeps its brackets. A pattern and not `URL`, whose
 * `hostname` React Native has not always had.
 */
function webHost(url: string): string | null {
  const match = /^https?:\/\/(?:[^@/?#]*@)?(\[[^\]/?#]*\]|[^:/?#[\]]+)(?::\d*)?(?:[/?#]|$)/i.exec(url.trim());
  return match ? match[1].toLowerCase().replace(/\.$/, '') : null;
}
