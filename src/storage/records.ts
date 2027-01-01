import { tabId, type TabId } from '@/domain/window-tabs';
import type { MatchKey } from '@/browser/match-key';
import type { IdentityKind } from '@/domain/validate-host-draft';
import { parseEnvironment, type EnvironmentSnapshot } from '@/topics/environment';

/** A machine Muxify can reach. Carries no credential — see Identity. */
export interface Host {
  id: string;
  displayName: string;
  address: string;
  port: number;
  /** Absolute path to tmux, for Hosts where it is not on a non-interactive PATH. */
  tmuxExecutablePath?: string;
  /** The Identity used to authenticate. Several Hosts may share one. */
  identityId: string;
  /** Reach the Host through Muxify's own Tailscale node, not the phone's network. */
  overTailscale?: boolean;
  /**
   * Turned off in Settings: the Host stays in Settings' Hosts list, and the app
   * shows it nowhere else and opens no Connection to it. Absent means on.
   */
  disabled?: true;
  /**
   * Hidden on Home: Home shows none of the Host's cards and holds no Connection
   * to it, but the Host stays on, so Go to of the Settings and a New Session
   * still find it. Home's ⋯ menu or Settings shows it again. Absent means shown.
   */
  hidden?: true;
}

/** The Hosts the app uses: every saved Host that is not turned off. The one list a screen or a start-up step reads in place of `Records.hosts`. */
export function enabledHosts(records: Pick<Records, 'hosts'>): Host[] {
  return records.hosts.filter((host) => host.disabled !== true);
}

/** The address that a Host's row shows under its name. The port shows only when it is not the SSH default. */
export function hostAddressLine(host: Pick<Host, 'address' | 'port'>): string {
  return host.port === 22 ? host.address : `${host.address}:${host.port}`;
}

/** The Hosts that Home draws: the enabled ones that are not hidden on Home. */
export function shownHosts(records: Pick<Records, 'hosts'>): Host[] {
  return enabledHosts(records).filter((host) => host.hidden !== true);
}

/** The enabled Host with this id, or undefined when it is not saved or is turned off. */
export function findEnabledHost(records: Pick<Records, 'hosts'>, hostId: string): Host | undefined {
  return enabledHosts(records).find((host) => host.id === hostId);
}

/**
 * Reads saved Hosts. A record from before Hosts could be turned off has no `disabled`, so it reads as on.
 * A record from the time Hosts had a colour (ADR 0084, superseded by ADR 0086) may carry a `colour`: it is dropped here, so the next save writes none.
 */
export function parseHosts(raw: unknown): Host[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry: Host & { disabled?: unknown; hidden?: unknown; colour?: unknown }) => {
    const { disabled, hidden, colour: _colour, ...host } = entry;
    return { ...host, ...(disabled === true ? { disabled } : {}), ...(hidden === true ? { hidden } : {}) };
  });
}

/**
 * Who Muxify authenticates as. Deliberately separate from Host so one
 * credential can serve several of them, and so the credential itself has one
 * place to live — the keychain, keyed by this record's id.
 */
export interface Identity {
  id: string;
  username: string;
  kind: IdentityKind;
}

/** A Host's key as last seen, for trust on first use (ticket 13). */
export interface Fingerprint {
  hostId: string;
  value: string;
  /** ISO 8601, so a record is readable without the app. */
  firstSeenAt: string;
}

/**
 * A Session this phone has opened, and when it last did.
 *
 * Not the Session itself — that lives on the Host and outlives every
 * Connection. This is Muxify's memory of one, and it is the only reason the
 * Host Screen can put Sessions in the order *you* last wanted them: tmux knows
 * when a Session was created and when it last saw activity, but not when this
 * phone last looked at it.
 *
 * Keyed by name rather than by any id, because a Session has no identity
 * beyond its name — kill it and make another with the same name and tmux
 * considers the matter closed, so Muxify does too.
 */
export interface RecentSession {
  hostId: string;
  name: string;
  /** ISO 8601, so a record is readable without the app. */
  lastOpenedAt: string;
}

/**
 * Where the user was when Muxify last closed: the Session of the last Attach
 * that reached its attached phase, and the Topic it was opened from, if any.
 * Reconnect on start opens it again. A Disconnect clears it, because a
 * Disconnect means "do not take me back".
 */
export interface LastPlace {
  hostId: string;
  session: string;
  topicId: string | null;
}

/**
 * The Topic or the Session that the Attach arrived at last, on any Host: the
 * one card that Home can mark (ADR 0115). One for the whole phone. Unlike the
 * Last Place, a Disconnect keeps it: it says where the user stopped, and
 * nothing opens it again.
 */
export interface LastOpened {
  hostId: string;
  /** Names the card of the Board view. */
  owner: PlaceOwner;
  /** Names the row of the Sessions view. A switch in one Topic changes it and keeps the owner. */
  session: string;
  /** ISO 8601 of the arrival. */
  at: string;
}

/** The page a Place has on top: a Phone Tab, with where it was left. */
export interface PlaceTab {
  /** The link the Phone Tab opened from. */
  url: string;
  /** The URL the Web View showed last, which a followed link moves away from `url`. */
  page: string;
  scrollY: number;
  /**
   * The id of the Window whose Phone Tab this is. A Place that an older build
   * wrote for a Browser Tab has none on disk: it reads as the Place's own
   * Window (ADR 0068).
   */
  window: string;
}

/**
 * What the phone remembers of a Browser Tab that is loaded on it: the page it
 * shows and its scroll. The Tab itself is the Window's, on the Host. The
 * record goes when the Tab is closed on any client, or its Window is gone.
 *
 * Its key is that of its Live Page: the Tab's id, or while it has none, Host,
 * owner, Window id and URL. The owner is the Topic the Attach held when the
 * page opened, else the Session. See ADR 0107.
 */
export interface PhoneTab {
  /** Null while the Window does not have the Tab: before the Host takes it, and always on a Host that takes no edits. */
  id: TabId | null;
  hostId: string;
  owner: PlaceOwner;
  /** tmux's id of the Window (`@12`). */
  window: string;
  /** The link that opened it, which a followed link does not change. */
  url: string;
  /** The URL the Web View showed last. */
  page: string;
  /** The page's own title as the Web View last read it; empty until it has one. */
  title: string;
  scrollY: number;
  /** ISO 8601 of the first open: a Listing read before it cannot say its Window is gone. */
  at: string;
}

/** What tells one Phone Tab, and its Live Page, from the others. */
export type PhoneTabKey = Pick<PhoneTab, 'id' | 'hostId' | 'owner' | 'window' | 'url'>;

/** Whether two keys are one Phone Tab. One with no id yet is the Tab that its link opened. */
export function samePhoneTab(left: PhoneTabKey, right: PhoneTabKey): boolean {
  if (left.id !== null && right.id !== null) return left.hostId === right.hostId && left.id === right.id;
  return left.hostId === right.hostId && left.window === right.window && left.url === right.url && sameOwner(left.owner, right.owner);
}

/**
 * Whose Place it is: the Topic the Attach holds, else its Session, by name.
 * A renamed Session is a new owner, with no Place.
 */
export type PlaceOwner =
  | { kind: 'topic'; topicId: string }
  | { kind: 'session'; session: string };

/** The owner of an Attach that holds `topicId` (null for none) and is in `session`. */
export function placeOwner(topicId: string | null, session: string): PlaceOwner {
  return topicId === null ? { kind: 'session', session } : { kind: 'topic', topicId };
}

export function sameOwner(left: PlaceOwner, right: PlaceOwner): boolean {
  return left.kind === 'topic'
    ? right.kind === 'topic' && left.topicId === right.topicId
    : right.kind === 'session' && left.session === right.session;
}

/** Whether `place` is the Place of this owner on this Host. */
export function samePlace(place: Place, hostId: string, owner: PlaceOwner): boolean {
  return place.hostId === hostId && sameOwner(place.owner, owner);
}

/** The owner's Place on this Host, or null when it has not been here. */
export function findPlace(records: Pick<Records, 'places'>, hostId: string, owner: PlaceOwner): Place | null {
  return records.places.find((place) => samePlace(place, hostId, owner)) ?? null;
}

/**
 * Where the user was in one Topic, or in one Session with no Topic, on this
 * phone: a Topic Place or a Session Place. One per owner of each Host.
 *
 * The phone's own: tmux's active Window is shared with the Mac and every
 * other Client, so it cannot say where *this* phone was. See ADR 0020.
 */
export interface Place {
  hostId: string;
  owner: PlaceOwner;
  /**
   * Session name. The Attach targets Sessions by name. The owner is the key
   * a lookup asks with, and this is where the Place is: a Topic has several
   * Sessions. For a Session Place the two are the same name, and parsePlace
   * refuses a saved one where they differ.
   */
  session: string;
  /** tmux's id (`@12`) first; index and name find it again after Reopen gives new ids. */
  window: { id: string; index: number; name: string } | null;
  /** tmux's Pane id (`%31`). */
  pane: string | null;
  /** Set while the Web View is on top. */
  tab: PlaceTab | null;
  /** ISO 8601. */
  at: string;
}

/** Everything the app persists, as it sits on disk. */
export interface Records {
  hosts: Host[];
  identities: Identity[];
  fingerprints: Fingerprint[];
  recentSessions: RecentSession[];
  lastPlace: LastPlace | null;
  lastOpened: LastOpened | null;
  places: Place[];
  phoneTabs: PhoneTab[];
  /** Page titles the phone has seen, the oldest first: see PageTitle. */
  pageTitles: PageTitle[];
  /** The latest Listing of each Host, at most one each: see SavedListing. */
  listings: SavedListing[];
}

export function emptyRecords(): Records {
  return { hosts: [], identities: [], fingerprints: [], recentSessions: [], lastPlace: null, lastOpened: null, places: [], phoneTabs: [], pageTitles: [], listings: [] };
}

/**
 * The last snapshot a Host Server pushed, and when the phone received it, in
 * clock milliseconds. A cold start shows it as the Host's Topics before the
 * Host answers. On disk the snapshot is in the Host's JSON layout, which
 * `parseEnvironment` reads: see `encodeEnvironment`.
 */
export interface SavedListing {
  topicWindows?: true;
  goTo?: true;
  hostId: string;
  snapshot: EnvironmentSnapshot;
  at: number;
}

/**
 * The title that the phone last saw for a page of one Host, by the page's match
 * key. The Mac sends no title for a Tab it did not take from History, so this
 * is the title a row shows for the page, in the Title Sheet or the Edge Drawer
 * (ADR 0068). A Host keeps its latest PAGE_TITLES_PER_HOST.
 */
export interface PageTitle {
  hostId: string;
  key: MatchKey;
  title: string;
}

export const PAGE_TITLES_PER_HOST = 500;

/** Puts the title last, as the most recent, and keeps the latest PAGE_TITLES_PER_HOST of its Host. */
export function withPageTitle(titles: readonly PageTitle[], entry: PageTitle): PageTitle[] {
  const others = titles.filter((candidate) => candidate.hostId !== entry.hostId || candidate.key !== entry.key);
  const own = others.filter((candidate) => candidate.hostId === entry.hostId);
  const dropped = new Set(own.slice(0, Math.max(0, own.length + 1 - PAGE_TITLES_PER_HOST)));
  return [...others.filter((candidate) => !dropped.has(candidate)), entry];
}

/**
 * The Last Place a saved value names, or null for a missing or bad one. Only
 * this field is checked: a bad one sends a cold start to the Hosts list, which
 * is a safe place to be.
 */
export function parseLastPlace(raw: unknown): LastPlace | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { hostId, session, topicId } = raw as Record<string, unknown>;
  if (typeof hostId !== 'string' || hostId === '') return null;
  if (typeof session !== 'string' || session === '') return null;
  if (topicId !== null && typeof topicId !== 'string') return null;
  return { hostId, session, topicId };
}

/** The Last Opened a saved value names, or null for a missing or bad one: Home then marks no card until the next arrival. */
export function parseLastOpened(raw: unknown): LastOpened | null {
  if (!isObject(raw)) return null;
  const { hostId, owner, session, at } = raw;
  const whose = parseOwner(owner);
  if (!whose || !isName(hostId) || !isName(session) || !isName(at)) return null;
  return { hostId, owner: whose, session, at };
}

/**
 * The Places a saved file names: `places`, and the `topicPlaces` that builds
 * before Session Places wrote, as Topic Places. A bad entry is dropped on its
 * own: its Topic or Session opens where the Host says, which is where it
 * opened before there were Places.
 */
export function parsePlaces(places: unknown, legacyTopicPlaces: unknown): Place[] {
  const current = Array.isArray(places) ? places.flatMap((entry) => parsePlace(entry) ?? []) : [];
  const legacy = Array.isArray(legacyTopicPlaces) ? legacyTopicPlaces.flatMap((entry) => {
    if (!isObject(entry) || !isName(entry.topicId)) return [];
    const { topicId, ...rest } = entry;
    return parsePlace({ ...rest, owner: { kind: 'topic', topicId } }) ?? [];
  }) : [];
  // A file holds one of the two. Were it both, `places` comes first, so it wins a lookup.
  return [...current, ...legacy];
}

/** The Phone Tabs a saved file names. A bad entry is dropped on its own: its row is gone, and the page was only a link. */
export function parsePhoneTabs(raw: unknown): PhoneTab[] {
  return Array.isArray(raw) ? raw.flatMap((entry) => parsePhoneTab(entry) ?? []) : [];
}

/** The page titles a saved file names. A bad entry is dropped on its own: a row then shows the Mac's title or the address. */
export function parsePageTitles(raw: unknown): PageTitle[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => (isObject(entry) && isName(entry.hostId) && isName(entry.key) && isName(entry.title)
    ? [{ hostId: entry.hostId, key: entry.key as MatchKey, title: entry.title }]
    : []));
}

/** The Listings a saved file names. A bad entry is dropped on its own: its Host shows no Topics until it answers. */
export function parseListings(raw: unknown): SavedListing[] {
  if (!Array.isArray(raw)) return [];
  const byHost = new Map<string, SavedListing>();
  for (const entry of raw) {
    if (!isObject(entry) || !isName(entry.hostId) || typeof entry.at !== 'number' || !Number.isFinite(entry.at)) continue;
    try {
      byHost.set(entry.hostId, {
        hostId: entry.hostId, snapshot: parseEnvironment(entry.snapshot), at: entry.at,
        ...(entry.topicWindows === true ? { topicWindows: true } : {}),
        ...(entry.goTo === true ? { goTo: true } : {}),
      });
    } catch {
      // A snapshot this build cannot read is the same as none.
    }
  }
  return [...byHost.values()];
}

function parsePhoneTab(raw: unknown): PhoneTab | null {
  if (!isObject(raw)) return null;
  const { id, hostId, owner, window, url, page, title, scrollY, at } = raw;
  const whose = parseOwner(owner);
  if (!whose || !isName(hostId) || !isName(window) || !isName(url) || !isName(page) || !isName(at)) return null;
  if (typeof scrollY !== 'number' || !Number.isFinite(scrollY)) return null;
  return { id: isName(id) ? tabId(id) : null, hostId, owner: whose, window, url, page, title: typeof title === 'string' ? title : '', scrollY, at };
}

function parsePlace(raw: unknown): Place | null {
  if (!isObject(raw)) return null;
  const { hostId, owner, session, window, pane, tab, at } = raw;
  if (!isName(hostId) || !isName(session) || typeof at !== 'string') return null;
  const whose = parseOwner(owner);
  if (!whose || (whose.kind === 'session' && whose.session !== session)) return null;
  if (pane !== null && !isName(pane)) return null;
  const placeWindow = window === null ? null : parseWindow(window);
  if (placeWindow === undefined) return null;
  const placeTab = tab === null ? null : parseTab(tab, placeWindow?.id);
  if (placeTab === undefined) return null;
  return { hostId, owner: whose, session, window: placeWindow, pane, tab: placeTab, at };
}

function parseOwner(raw: unknown): PlaceOwner | null {
  if (!isObject(raw)) return null;
  if (raw.kind === 'topic' && isName(raw.topicId)) return { kind: 'topic', topicId: raw.topicId };
  if (raw.kind === 'session' && isName(raw.session)) return { kind: 'session', session: raw.session };
  return null;
}

function parseWindow(raw: unknown): Place['window'] | undefined {
  if (!isObject(raw)) return undefined;
  const { id, index, name } = raw;
  if (!isName(id) || !Number.isInteger(index) || typeof name !== 'string') return undefined;
  return { id, index: index as number, name };
}

/** `placeWindow` is the Window the Place holds: the one a Tab with no Window of its own, from an older build, belongs to. */
function parseTab(raw: unknown, placeWindow: string | undefined): PlaceTab | null | undefined {
  if (!isObject(raw)) return undefined;
  const { url, page, scrollY, window } = raw;
  if (!isName(url) || !isName(page) || typeof scrollY !== 'number' || !Number.isFinite(scrollY)) return undefined;
  if (window === undefined) return placeWindow === undefined ? null : { url, page, scrollY, window: placeWindow };
  return isName(window) ? { url, page, scrollY, window } : undefined;
}

function isObject(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null;
}

function isName(raw: unknown): raw is string {
  return typeof raw === 'string' && raw !== '';
}
