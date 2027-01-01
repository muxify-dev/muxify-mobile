import type { TabId } from '@/domain/window-tabs';
import type { MatchKey } from '@/browser/match-key';
import { systemClock } from '@/lib/clock';
import { encodeEnvironment } from '@/topics/environment';

import {
  emptyRecords,
  findEnabledHost,
  findPlace,
  type Fingerprint,
  type Host,
  type Identity,
  type LastOpened,
  type LastPlace,
  parseHosts,
  parseLastOpened,
  parseLastPlace,
  parseListings,
  parsePageTitles,
  parsePhoneTabs,
  parsePlaces,
  type PhoneTab,
  type PhoneTabKey,
  type Place,
  type PageTitle,
  type PlaceOwner,
  type RecentSession,
  type Records,
  type SavedListing,
  sameOwner,
  samePhoneTab,
  samePlace,
  withPageTitle,
} from './records';

/** Where the JSON lives. The one seam between the store and the filesystem. */
export interface JsonFile {
  read(): Promise<string | null>;
  write(contents: string): Promise<void>;
}

/**
 * Where credentials live: the device keychain, never the JSON.
 *
 * A password or a private key in a JSON file is readable by anything that can
 * read the app's container, including a backup. The keychain is the only place
 * on iOS that is not.
 */
export interface Secrets {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface SaveHostInput {
  host: Omit<Host, 'id' | 'identityId'> & { id?: string };
  identity: Omit<Identity, 'id'> & { id?: string };
  /** The password or private key. Goes to the keychain, keyed by Identity. */
  credential: string;
}

export interface HostStore {
  load(): Promise<Records>;
  saveHost(input: SaveHostInput): Promise<Host>;
  removeHost(hostId: string): Promise<void>;
  /** Turns a saved Host off or on. The Host keeps its place, credential and records. */
  setHostDisabled(hostId: string, disabled: boolean): Promise<void>;
  /** Hides a saved Host on Home or shows it again. The Host stays on. */
  setHostHidden(hostId: string, hidden: boolean): Promise<void>;
  /**
   * Puts the Hosts in the order of these ids, which is the order Home and
   * Settings show them in. A Host the ids leave out keeps its place after the
   * ones they name, and an id that is no Host is ignored, so a reorder made
   * from a stale list cannot drop a Host.
   */
  reorderHosts(hostIds: string[]): Promise<void>;
  /** The credential for a Host, read from the keychain at Connection time. */
  credentialFor(hostId: string): Promise<string | null>;
  rememberFingerprint(hostId: string, value: string): Promise<void>;
  fingerprintFor(hostId: string): Promise<Fingerprint | undefined>;
  /** Records that this phone has just opened a Session, stamped now. */
  rememberSession(hostId: string, name: string): Promise<void>;
  /** A Host's remembered Sessions, most recently opened first. */
  recentSessionsFor(hostId: string): Promise<RecentSession[]>;
  /** Records where the user is now, for Reconnect on start. */
  rememberLastPlace(place: LastPlace): Promise<void>;
  /** Forgets it, so the next cold start opens the Hosts list. */
  forgetLastPlace(): Promise<void>;
  /** Records the Topic or Session the Attach arrived at, stamped now. An arrival at the one it holds writes nothing. */
  rememberLastOpened(opened: Omit<LastOpened, 'at'>): Promise<void>;
  /**
   * The Last Opened, from the records that the store last read or wrote, or
   * null when there is none. The same object until it changes, as `pageRecords`.
   */
  lastOpened(): LastOpened | null;
  /** Hears each change of `lastOpened()`. Answers the way to stop hearing. */
  subscribeLastOpened(listener: () => void): () => void;
  /** Where the user was in this Topic, or this Session with no Topic, on this phone; null when it has not been here. */
  placeFor(hostId: string, owner: PlaceOwner): Promise<Place | null>;
  /** Replaces its owner's Place. A Disconnect keeps them: see forgetLastPlace. */
  rememberPlace(place: Place): Promise<void>;
  /**
   * Deletes each Session Place of the Host whose Session is not in `had`: the
   * names of every Session that a complete read found live or as a Dormant
   * Board Session. Topic Places stay, and so does a Session Place written at
   * or after `readAt`, the time of that read: its Session can be newer than
   * the read.
   */
  pruneSessionPlaces(hostId: string, had: ReadonlySet<string>, readAt: Date): Promise<void>;
  /** The latest Listing saved for the Host, or null: what a cold start shows before the Host answers. */
  listingFor(hostId: string): Promise<SavedListing | null>;
  /** Saves the Listing as the Host's only one. A Host that is no longer saved gets none. */
  saveListing(entry: SavedListing): Promise<void>;
  /** The Phone Tabs of this Host, in the order they were opened. */
  phoneTabsFor(hostId: string): Promise<PhoneTab[]>;
  /** Adds the Phone Tab, or replaces the one with its key and keeps its place in the order. */
  rememberPhoneTab(tab: PhoneTab): Promise<void>;
  /** The Window has the Phone Tab as the Tab `id`. An older Phone Tab of that Tab goes: it is one Tab. */
  identifyPhoneTab(key: PhoneTabKey, id: TabId): Promise<void>;
  /** The Tab is closed: deletes the Phone Tab with this key, and a Place no longer opens its page. */
  forgetPhoneTab(key: PhoneTabKey): Promise<void>;
  /**
   * Deletes each Phone Tab of the Host whose Window is not in `had`: the ids
   * of every Window of a Listing that was complete for the Host. The caller
   * never passes a Listing that is missing or partial. A Phone Tab opened at
   * or after `readAt`, the time of that Listing, stays: its Window can be
   * newer than the Listing.
   */
  prunePhoneTabs(hostId: string, had: ReadonlySet<string>, readAt: Date): Promise<void>;
  /**
   * The phone's own pages of every Host, from the records that the store last
   * read or wrote, or null before its first read. The same object until a
   * write changes them, so a screen can render from it with
   * `useSyncExternalStore` and needs no read of its own.
   */
  pageRecords(): PageRecords | null;
  /** Hears each change of `pageRecords()`. Answers the way to stop hearing. */
  subscribePageRecords(listener: () => void): () => void;
  /** The title that the phone last saw for each page of this Host, by match key. */
  pageTitlesFor(hostId: string): Promise<ReadonlyMap<MatchKey, string>>;
  /**
   * Remembers `title` as the latest for each of these pages of the Host. An
   * empty title is no title and is not kept. A Host keeps its 500 latest.
   */
  rememberPageTitle(hostId: string, keys: readonly MatchKey[], title: string): Promise<void>;
}

/** The records of the phone's own pages: see HostStore.pageRecords. */
export interface PageRecords {
  phoneTabs: readonly PhoneTab[];
  pageTitles: readonly PageTitle[];
}

/** How a credential is addressed in the keychain. */
export function credentialKey(identityId: string): string {
  return `muxify.identity.${identityId}`;
}

/**
 * Everything Muxify remembers between launches.
 *
 * Records are JSON and credentials are not: the split is the whole point, and
 * it is enforced here rather than trusted to callers. A Host record never
 * carries a password or a key, and nothing writes one into the file.
 *
 * Reads go through the file every time rather than a cache. The records are a
 * handful of small objects, the app is not chatty with them, and a cache would
 * be one more thing that can disagree with what is on disk.
 *
 * Two parts have a copy in memory, for screens that must render from them with
 * no file read: `pageRecords`, as the Edge Drawer and the Title Sheet list a
 * Phone Tab in the same render that opens them, and `lastOpened`, as Home marks
 * its card. Every write goes through `save` here, which updates the copies, so
 * they cannot disagree with the file.
 */
export function createHostStore(
  file: JsonFile,
  secrets: Secrets,
  newId: () => string = randomId,
  now: () => Date = () => new Date(systemClock.now()),
): HostStore {
  const pages = keptCopy<PageRecords>();
  const opened = keptCopy<LastOpened | null>();
  let loaded = false;
  function keep(records: Records): void {
    loaded = true;
    pages.keep({ phoneTabs: records.phoneTabs, pageTitles: records.pageTitles });
    opened.keep(records.lastOpened);
  }

  async function load(): Promise<Records> {
    const records = await read();
    // A read never replaces the copies: a write that ran while the file was
    // read is newer than what the read found.
    if (!loaded) keep(records);
    return records;
  }

  async function read(): Promise<Records> {
    const contents = await file.read();
    if (contents === null || contents.trim() === '') return emptyRecords();
    try {
      const parsed = JSON.parse(contents) as Partial<Records>;
      return {
        hosts: parseHosts(parsed.hosts),
        identities: parsed.identities ?? [],
        fingerprints: parsed.fingerprints ?? [],
        recentSessions: parsed.recentSessions ?? [],
        lastPlace: parseLastPlace(parsed.lastPlace),
        lastOpened: parseLastOpened(parsed.lastOpened),
        places: parsePlaces(parsed.places, (parsed as { topicPlaces?: unknown }).topicPlaces),
        phoneTabs: parsePhoneTabs(parsed.phoneTabs),
        pageTitles: parsePageTitles(parsed.pageTitles),
        listings: parseListings(parsed.listings),
      };
    } catch {
      // Unreadable records are treated as none rather than as a crash on
      // launch. The alternative is an app that cannot start until someone
      // clears its storage by hand.
      return emptyRecords();
    }
  }

  const save = async (records: Records) => {
    const onDisk = { ...records, listings: records.listings.map((entry) => ({ ...entry, snapshot: encodeEnvironment(entry.snapshot) })) };
    await file.write(JSON.stringify(onDisk, null, 2));
    keep(records);
  };

  // Each change reads the whole file and writes it back. Two at once, such as
  // the Attach's Place write and a prune of Session Places, would each write
  // what it read, and one change would be lost. So changes run one at a time.
  let changes: Promise<unknown> = Promise.resolve();
  function exclusive<T>(change: () => Promise<T>): Promise<T> {
    const run = changes.then(change);
    changes = run.catch(() => {});
    return run;
  }

  return {
    load,

    saveHost({ host, identity, credential }: SaveHostInput): Promise<Host> {
      return exclusive(async () => {
        const records = await load();
        const identityId = identity.id ?? newId();
        const hostId = host.id ?? newId();

        const savedIdentity: Identity = {
          id: identityId,
          username: identity.username,
          kind: identity.kind,
        };
        // An edit of the form keeps a Host's on/off: only Settings' switch changes it.
        const before = records.hosts.find((candidate) => candidate.id === hostId);
        const savedHost: Host = {
          ...host,
          id: hostId,
          identityId,
          ...(before?.disabled === true ? { disabled: true as const } : {}),
          ...(before?.hidden === true ? { hidden: true as const } : {}),
        };

        await save({
          ...records,
          hosts: replaceById(records.hosts, savedHost),
          identities: replaceById(records.identities, savedIdentity),
        });
        // Written after the records, so a failed keychain write cannot leave a
        // credential belonging to a Host that was never saved.
        if (credential !== '') {
          await secrets.set(credentialKey(identityId), credential);
        }
        return savedHost;
      });
    },

    removeHost(hostId: string): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const host = records.hosts.find((candidate) => candidate.id === hostId);
        if (!host) return;

        const hosts = records.hosts.filter((candidate) => candidate.id !== hostId);
        // An Identity may serve several Hosts, so it only goes when the last one
        // that used it does — deleting a credential another Host still needs
        // would break that Host silently.
        const stillUsed = hosts.some((candidate) => candidate.identityId === host.identityId);

        await save({
          hosts,
          identities: stillUsed
            ? records.identities
            : records.identities.filter((candidate) => candidate.id !== host.identityId),
          fingerprints: records.fingerprints.filter((candidate) => candidate.hostId !== hostId),
          recentSessions: records.recentSessions.filter(
            (candidate) => candidate.hostId !== hostId,
          ),
          lastPlace: records.lastPlace?.hostId === hostId ? null : records.lastPlace,
          lastOpened: records.lastOpened?.hostId === hostId ? null : records.lastOpened,
          places: records.places.filter((candidate) => candidate.hostId !== hostId),
          phoneTabs: records.phoneTabs.filter((candidate) => candidate.hostId !== hostId),
          pageTitles: records.pageTitles.filter((candidate) => candidate.hostId !== hostId),
          listings: records.listings.filter((candidate) => candidate.hostId !== hostId),
        });
        if (!stillUsed) {
          await secrets.remove(credentialKey(host.identityId));
        }
      });
    },

    setHostDisabled(hostId: string, disabled: boolean): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const hosts = records.hosts.map((host) => {
          if (host.id !== hostId) return host;
          const { disabled: _, ...rest } = host;
          return disabled ? { ...rest, disabled: true as const } : rest;
        });
        await save({ ...records, hosts });
      });
    },

    setHostHidden(hostId: string, hidden: boolean): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const hosts = records.hosts.map((host) => {
          if (host.id !== hostId) return host;
          const { hidden: _, ...rest } = host;
          return hidden ? { ...rest, hidden: true as const } : rest;
        });
        await save({ ...records, hosts });
      });
    },

    reorderHosts(hostIds: string[]): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const named = hostIds.flatMap((id) => records.hosts.find((host) => host.id === id) ?? []);
        const rest = records.hosts.filter((host) => !named.includes(host));
        await save({ ...records, hosts: [...new Set(named), ...rest] });
      });
    },

    async credentialFor(hostId: string): Promise<string | null> {
      const records = await load();
      const host = records.hosts.find((candidate) => candidate.id === hostId);
      if (!host) return null;
      return secrets.get(credentialKey(host.identityId));
    },

    rememberFingerprint(hostId: string, value: string): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const existing = records.fingerprints.find((candidate) => candidate.hostId === hostId);
        const fingerprint: Fingerprint = {
          hostId,
          value,
          // Kept from the original sighting: when a key was first trusted is the
          // interesting fact, not when it was last confirmed.
          firstSeenAt: existing?.firstSeenAt ?? now().toISOString(),
        };
        await save({
          ...records,
          fingerprints: [
            ...records.fingerprints.filter((candidate) => candidate.hostId !== hostId),
            fingerprint,
          ],
        });
      });
    },

    async fingerprintFor(hostId: string): Promise<Fingerprint | undefined> {
      const records = await load();
      return records.fingerprints.find((candidate) => candidate.hostId === hostId);
    },

    rememberSession(hostId: string, name: string): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        await save({
          ...records,
          recentSessions: [
            ...records.recentSessions.filter((candidate) => !sameSession(candidate, hostId, name)),
            { hostId, name, lastOpenedAt: now().toISOString() },
          ],
        });
      });
    },

    async recentSessionsFor(hostId: string): Promise<RecentSession[]> {
      const records = await load();
      return records.recentSessions
        .filter((candidate) => candidate.hostId === hostId)
        .sort(byMostRecentlyOpened);
    },

    rememberLastPlace(place: LastPlace): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        await save({ ...records, lastPlace: place });
      });
    },

    forgetLastPlace(): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        if (records.lastPlace === null) return;
        await save({ ...records, lastPlace: null });
      });
    },

    rememberLastOpened({ hostId, owner, session }): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const had = records.lastOpened;
        if (had !== null && had.hostId === hostId && had.session === session && sameOwner(had.owner, owner)) return;
        await save({ ...records, lastOpened: { hostId, owner, session, at: now().toISOString() } });
      });
    },

    lastOpened: () => opened.get() ?? null,
    subscribeLastOpened: opened.subscribe,

    async placeFor(hostId: string, owner: PlaceOwner): Promise<Place | null> {
      const records = await load();
      return findPlace(records, hostId, owner);
    },

    rememberPlace(place: Place): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        await save({
          ...records,
          places: [...records.places.filter((candidate) => !samePlace(candidate, place.hostId, place.owner)), place],
        });
      });
    },

    pruneSessionPlaces(hostId: string, had: ReadonlySet<string>, readAt: Date): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const places = records.places.filter((candidate) =>
          candidate.hostId !== hostId
          || candidate.owner.kind !== 'session'
          || had.has(candidate.owner.session)
          || Date.parse(candidate.at) >= readAt.getTime());
        if (places.length === records.places.length) return;
        await save({ ...records, places });
      });
    },

    async listingFor(hostId: string): Promise<SavedListing | null> {
      const records = await load();
      return records.listings.find((candidate) => candidate.hostId === hostId) ?? null;
    },

    saveListing(entry: SavedListing): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        // A push saved after its Host was removed would bring the Listing back.
        // A Host turned off has no push to save; one in flight is dropped.
        if (!findEnabledHost(records, entry.hostId)) return;
        await save({ ...records, listings: [...records.listings.filter((candidate) => candidate.hostId !== entry.hostId), entry] });
      });
    },

    async phoneTabsFor(hostId: string): Promise<PhoneTab[]> {
      const records = await load();
      return records.phoneTabs.filter((candidate) => candidate.hostId === hostId);
    },

    rememberPhoneTab(tab: PhoneTab): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const known = records.phoneTabs.some((candidate) => samePhoneTab(candidate, tab));
        await save({
          ...records,
          phoneTabs: known
            ? records.phoneTabs.map((candidate) => (samePhoneTab(candidate, tab) ? { ...tab, id: tab.id ?? candidate.id, at: candidate.at } : candidate))
            : [...records.phoneTabs, tab],
        });
      });
    },

    identifyPhoneTab(key, id): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const found = records.phoneTabs.find((candidate) => samePhoneTab(candidate, key));
        if (!found) return;
        await save({
          ...records,
          phoneTabs: records.phoneTabs
            .filter((candidate) => candidate === found || candidate.hostId !== key.hostId || candidate.id !== id)
            .map((candidate) => (candidate === found ? { ...found, id } : candidate)),
        });
      });
    },

    forgetPhoneTab(key): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const gone = records.phoneTabs.filter((candidate) => samePhoneTab(candidate, key));
        if (gone.length === 0) return;
        const phoneTabs = records.phoneTabs.filter((candidate) => !gone.includes(candidate));
        const places = records.places.map((place) => {
          const { tab } = place;
          const closed = tab !== null && gone.some((each) =>
            each.hostId === place.hostId && sameOwner(each.owner, place.owner) && each.window === tab.window && each.url === tab.url);
          return closed ? { ...place, tab: null } : place;
        });
        await save({ ...records, phoneTabs, places });
      });
    },

    prunePhoneTabs(hostId: string, had: ReadonlySet<string>, readAt: Date): Promise<void> {
      return exclusive(async () => {
        const records = await load();
        const phoneTabs = records.phoneTabs.filter((candidate) =>
          candidate.hostId !== hostId
          || had.has(candidate.window)
          || Date.parse(candidate.at) >= readAt.getTime());
        if (phoneTabs.length === records.phoneTabs.length) return;
        await save({ ...records, phoneTabs });
      });
    },

    pageRecords: pages.get,
    subscribePageRecords: pages.subscribe,

    async pageTitlesFor(hostId: string): Promise<ReadonlyMap<MatchKey, string>> {
      const records = await load();
      return new Map(records.pageTitles.filter((entry) => entry.hostId === hostId).map((entry) => [entry.key, entry.title]));
    },

    rememberPageTitle(hostId: string, keys: readonly MatchKey[], title: string): Promise<void> {
      if (title === '') return Promise.resolve();
      return exclusive(async () => {
        const records = await load();
        const pageTitles = [...new Set(keys)].reduce((titles, key) => withPageTitle(titles, { hostId, key, title }), records.pageTitles);
        await save({ ...records, pageTitles });
      });
    },
  };
}

/** A part of the records in memory, with who hears its changes. Null until the first `keep`. */
function keptCopy<T>() {
  let value: T | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    keep(next: T): void {
      // Each read parses new objects, so a write of another record would look
      // like a change: the copy changes only when what it holds does.
      if (JSON.stringify(value) === JSON.stringify(next)) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

function sameSession(candidate: RecentSession, hostId: string, name: string): boolean {
  return candidate.hostId === hostId && candidate.name === name;
}

/**
 * Most recently opened first, and by name when two were opened in the same
 * millisecond — which is not a real case, but an order that depends on how the
 * file happened to be written is a list that reshuffles itself for no reason.
 */
function byMostRecentlyOpened(left: RecentSession, right: RecentSession): number {
  if (left.lastOpenedAt !== right.lastOpenedAt) {
    return left.lastOpenedAt < right.lastOpenedAt ? 1 : -1;
  }
  return left.name.localeCompare(right.name);
}

function replaceById<T extends { id: string }>(items: T[], item: T): T[] {
  const index = items.findIndex((candidate) => candidate.id === item.id);
  if (index === -1) return [...items, item];
  return items.map((candidate) => (candidate.id === item.id ? item : candidate));
}

function randomId(): string {
  return `${systemClock.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
