import { matchKey } from '@/browser/match-key';

import { createHostStore, credentialKey, type JsonFile, type Secrets } from './store';

import { parseEnvironment } from '@/topics/environment';
import { snapshotPush } from '@/test-support/fake-host-server';

import { shownHosts, type PhoneTab, type Place } from './records';

function fakeStorage(initial: string | null = null) {
  let contents = initial;
  const vault = new Map<string, string>();
  const file: JsonFile = {
    read: async () => contents,
    write: async (next) => {
      contents = next;
    },
  };
  const secrets: Secrets = {
    get: async (key) => vault.get(key) ?? null,
    set: async (key, value) => {
      vault.set(key, value);
    },
    remove: async (key) => {
      vault.delete(key);
    },
  };
  return { file, secrets, vault, written: () => contents ?? '' };
}

function ids() {
  let next = 0;
  return () => `id${++next}`;
}

/** A clock that ticks a second per read, so an order is an order. */
function clock() {
  let seconds = 0;
  return () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++seconds));
}

const HOST = {
  displayName: 'Build box',
  address: '10.0.0.4',
  port: 22,
};
const IDENTITY = { username: 'evgeny', kind: 'password' as const };

describe('saveHost', () => {
  it('stores the Host and its Identity, and hands back what was saved', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });

    expect(saved).toEqual({ ...HOST, id: 'id2', identityId: 'id1', colour: 'blue' });
    const records = await store.load();
    expect(records.hosts).toHaveLength(1);
    expect(records.identities).toEqual([{ id: 'id1', username: 'evgeny', kind: 'password' }]);
  });

  it('never writes the credential into the JSON', async () => {
    // The whole point of the split: a password in a file is readable by
    // anything that can read the app's container, including a backup.
    const { file, secrets, written } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });

    expect(written()).not.toContain('hunter2');
  });

  it('puts the credential in the keychain, keyed by Identity', async () => {
    const { file, secrets, vault } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });

    expect(vault.get(credentialKey('id1'))).toBe('hunter2');
  });

  it('edits a Host in place rather than adding a second one', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });

    await store.saveHost({
      host: { ...HOST, id: saved.id, displayName: 'Renamed' },
      identity: { ...IDENTITY, id: saved.identityId },
      credential: 'x',
    });

    const records = await store.load();
    expect(records.hosts).toHaveLength(1);
    expect(records.hosts[0].displayName).toBe('Renamed');
  });

  it('leaves an existing credential alone when none is given', async () => {
    // Editing an address should not require retyping a private key.
    const { file, secrets, vault } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'keep-me' });

    await store.saveHost({
      host: { ...HOST, id: saved.id, address: '10.0.0.5' },
      identity: { ...IDENTITY, id: saved.identityId },
      credential: '',
    });

    expect(vault.get(credentialKey(saved.identityId))).toBe('keep-me');
  });
});

describe('removeHost', () => {
  it('removes the Host and its credential', async () => {
    const { file, secrets, vault } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });

    await store.removeHost(saved.id);

    expect((await store.load()).hosts).toEqual([]);
    expect(vault.size).toBe(0);
  });

  it('keeps a credential another Host still uses', async () => {
    // Identities are shared on purpose, so deletion has to check.
    const { file, secrets, vault } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const first = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'shared' });
    await store.saveHost({
      host: { ...HOST, displayName: 'Second' },
      identity: { ...IDENTITY, id: first.identityId },
      credential: '',
    });

    await store.removeHost(first.id);

    expect(vault.get(credentialKey(first.identityId))).toBe('shared');
    expect((await store.load()).identities).toHaveLength(1);
  });

  it('forgets the Host key it had recorded', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });
    await store.rememberFingerprint(saved.id, 'SHA256:abc');

    await store.removeHost(saved.id);

    expect((await store.load()).fingerprints).toEqual([]);
  });

  it('does nothing for a Host that is not there', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    await expect(store.removeHost('gone')).resolves.toBeUndefined();
  });
});

describe('credentialFor', () => {
  it('reads the credential of the Host’s Identity', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });

    await expect(store.credentialFor(saved.id)).resolves.toBe('hunter2');
  });

  it('is null for a Host that is not there', async () => {
    const { file, secrets } = fakeStorage();

    await expect(createHostStore(file, secrets).credentialFor('gone')).resolves.toBeNull();
  });
});

describe('fingerprints', () => {
  it('records one on first sight and reads it back', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    await store.rememberFingerprint('h1', 'SHA256:abc');

    expect((await store.fingerprintFor('h1'))?.value).toBe('SHA256:abc');
  });

  it('keeps the original sighting time when the key is replaced', async () => {
    // When a key was first trusted is the interesting fact.
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    await store.rememberFingerprint('h1', 'SHA256:abc');
    const first = await store.fingerprintFor('h1');

    await store.rememberFingerprint('h1', 'SHA256:def');
    const second = await store.fingerprintFor('h1');

    expect(second?.value).toBe('SHA256:def');
    expect(second?.firstSeenAt).toBe(first?.firstSeenAt);
  });

  it('is undefined for a Host never connected to', async () => {
    const { file, secrets } = fakeStorage();

    await expect(createHostStore(file, secrets).fingerprintFor('h1')).resolves.toBeUndefined();
  });
});

describe('load', () => {
  it('is empty on a fresh install', async () => {
    const { file, secrets } = fakeStorage(null);

    await expect(createHostStore(file, secrets).load()).resolves.toEqual({
      hosts: [],
      identities: [],
      fingerprints: [],
      recentSessions: [],
      lastPlace: null,
      places: [],
      phoneTabs: [],
      pageTitles: [],
      listings: [],
    });
  });

  it('treats unreadable records as none rather than failing to launch', async () => {
    const { file, secrets } = fakeStorage('{ not json');

    await expect(createHostStore(file, secrets).load()).resolves.toEqual({
      hosts: [],
      identities: [],
      fingerprints: [],
      recentSessions: [],
      lastPlace: null,
      places: [],
      phoneTabs: [],
      pageTitles: [],
      listings: [],
    });
  });

  it('fills in a missing section of an older file', async () => {
    const { file, secrets } = fakeStorage('{"hosts":[]}');

    await expect(createHostStore(file, secrets).load()).resolves.toEqual({
      hosts: [],
      identities: [],
      fingerprints: [],
      recentSessions: [],
      lastPlace: null,
      places: [],
      phoneTabs: [],
      pageTitles: [],
      listings: [],
    });
  });
});

describe('recent Sessions', () => {
  it('remembers a Session against its Host, most recently opened first', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids(), clock());

    await store.rememberSession('host1', 'dotfiles');
    await store.rememberSession('host1', 'muxify');

    expect((await store.recentSessionsFor('host1')).map((s) => s.name)).toEqual([
      'muxify',
      'dotfiles',
    ]);
  });

  it('moves a Session back to the top when it is opened again', async () => {
    // The order is the point of the record: the list should answer "where was
    // I", and a Session opened twice is not older than one opened once.
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids(), clock());

    await store.rememberSession('host1', 'dotfiles');
    await store.rememberSession('host1', 'muxify');
    await store.rememberSession('host1', 'dotfiles');

    const recent = await store.recentSessionsFor('host1');
    expect(recent.map((s) => s.name)).toEqual(['dotfiles', 'muxify']);
    expect(recent).toHaveLength(2);
  });

  it('keeps each Host to its own Sessions', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids(), clock());

    await store.rememberSession('host1', 'shared-name');
    await store.rememberSession('host2', 'shared-name');

    expect(await store.recentSessionsFor('host1')).toHaveLength(1);
    expect(await store.recentSessionsFor('host2')).toHaveLength(1);
  });

  it('forgets a Host’s Sessions along with the Host', async () => {
    // Otherwise a Host deleted and re-added comes back haunted by the Sessions
    // of the one before it.
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const host = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });
    await store.rememberSession(host.id, 'muxify');

    await store.removeHost(host.id);

    expect(await store.recentSessionsFor(host.id)).toEqual([]);
  });

  it('reads records written before recent Sessions existed', async () => {
    const { file, secrets } = fakeStorage('{"hosts":[],"identities":[],"fingerprints":[]}');
    const store = createHostStore(file, secrets, ids());

    expect((await store.load()).recentSessions).toEqual([]);
  });
});

describe('the Last Place', () => {
  it('is none until a Session has been reached', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    expect((await store.load()).lastPlace).toBeNull();
  });

  it('keeps the place the Attach wrote, and the next one replaces it', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());

    await store.rememberLastPlace({ hostId: 'host1', session: 'dotfiles', topicId: 'topic1' });
    await store.rememberLastPlace({ hostId: 'host1', session: 'muxify', topicId: null });

    expect((await store.load()).lastPlace).toEqual({
      hostId: 'host1',
      session: 'muxify',
      topicId: null,
    });
  });

  it('is cleared by a Disconnect, and other records stay', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids(), clock());
    await store.rememberSession('host1', 'dotfiles');
    await store.rememberLastPlace({ hostId: 'host1', session: 'dotfiles', topicId: null });

    await store.forgetLastPlace();

    const records = await store.load();
    expect(records.lastPlace).toBeNull();
    expect(records.recentSessions.map((s) => s.name)).toEqual(['dotfiles']);
  });

  it('survives saving a Host, and goes with the Host it names', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });
    await store.rememberLastPlace({ hostId: saved.id, session: 'work', topicId: null });

    await store.saveHost({
      host: { ...HOST, id: saved.id, displayName: 'Renamed' },
      identity: { ...IDENTITY, id: saved.identityId },
      credential: '',
    });
    expect((await store.load()).lastPlace?.session).toBe('work');

    await store.removeHost(saved.id);
    expect((await store.load()).lastPlace).toBeNull();
  });

  it.each([
    ['missing', {}],
    ['not an object', { lastPlace: 'host1:work' }],
    ['without a Host', { lastPlace: { session: 'work', topicId: null } }],
    ['with an empty Session', { lastPlace: { hostId: 'host1', session: '', topicId: null } }],
    ['with a Topic that is not text', { lastPlace: { hostId: 'host1', session: 'work', topicId: 4 } }],
    ['from before it had a Topic', { lastPlace: { hostId: 'host1', session: 'work' } }],
  ])('reads as none when it is %s, and the other records still load', async (_, saved) => {
    const { file, secrets } = fakeStorage(JSON.stringify({ hosts: [{ id: 'host1' }], ...saved }));
    const store = createHostStore(file, secrets, ids());

    const records = await store.load();
    expect(records.lastPlace).toBeNull();
    expect(records.hosts).toHaveLength(1);
  });
});

describe('reorderHosts', () => {
  async function savedHosts(names: string[]) {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const saved = [];
    for (const displayName of names) {
      saved.push(await store.saveHost({ host: { ...HOST, displayName }, identity: IDENTITY, credential: 'x' }));
    }
    return { store, saved };
  }
  const order = async (store: ReturnType<typeof createHostStore>) =>
    (await store.load()).hosts.map((host) => host.displayName);

  it('puts a new Host at the end', async () => {
    const { store } = await savedHosts(['one', 'two', 'three']);

    expect(await order(store)).toEqual(['one', 'two', 'three']);
  });

  it('keeps the order it is given, and editing a Host does not move it', async () => {
    const { store, saved } = await savedHosts(['one', 'two', 'three']);

    await store.reorderHosts([saved[2]!.id, saved[0]!.id, saved[1]!.id]);
    await store.saveHost({
      host: { ...HOST, id: saved[0]!.id, displayName: 'one, renamed' },
      identity: { ...IDENTITY, id: saved[0]!.identityId },
      credential: '',
    });

    expect(await order(store)).toEqual(['three', 'one, renamed', 'two']);
  });

  it('keeps a Host the order leaves out, and ignores an id that is no Host', async () => {
    const { store, saved } = await savedHosts(['one', 'two', 'three']);

    await store.reorderHosts([saved[2]!.id, 'gone']);

    expect(await order(store)).toEqual(['three', 'one', 'two']);
  });
});

describe('Places', () => {
  const place = (over: Partial<Place> = {}): Place => ({
    hostId: 'host1',
    owner: { kind: 'topic', topicId: 'topic1' },
    session: 'work',
    window: { id: '@2', index: 1, name: 'editor' },
    pane: '%7',
    tab: { url: 'http://100.64.0.1:3000/', page: 'http://100.64.0.1:3000/docs', scrollY: 420, window: '@2' },
    at: '2026-11-15T10:00:00.000Z',
    ...over,
  });
  const sessionPlace = (over: Partial<Place> = {}): Place =>
    place({ owner: { kind: 'session', session: 'work' }, ...over });
  /** A read after every Place above was written. */
  const readLater = new Date('2026-11-15T11:00:00.000Z');

  it('keeps one per owner of each Host, a Topic or a Session, and reads it back after a relaunch', async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    await store.rememberPlace(place());
    await store.rememberPlace(place({ hostId: 'host2' }));
    await store.rememberPlace(sessionPlace({ pane: '%9' }));
    await store.rememberPlace(place({ pane: '%8', tab: null }));

    const relaunched = createHostStore(fakeStorage(storage.written()).file, storage.secrets);
    expect(await relaunched.placeFor('host1', { kind: 'topic', topicId: 'topic1' })).toEqual(place({ pane: '%8', tab: null }));
    expect(await relaunched.placeFor('host2', { kind: 'topic', topicId: 'topic1' })).toEqual(place({ hostId: 'host2' }));
    expect(await relaunched.placeFor('host1', { kind: 'session', session: 'work' })).toEqual(sessionPlace({ pane: '%9' }));
    expect(await relaunched.placeFor('host1', { kind: 'topic', topicId: 'other' })).toBeNull();
    expect(await relaunched.placeFor('host1', { kind: 'session', session: 'renamed' })).toBeNull();
  });

  it("keeps the Window of a Place's Phone Tab, and reads an older Tab with no Window as a Phone Tab of the Place's Window", async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    const phone = { url: 'http://localhost:3000/', page: 'http://localhost:3000/docs', scrollY: 5, window: '@3' };
    await store.rememberPlace(place({ tab: phone }));

    const relaunched = createHostStore(fakeStorage(storage.written()).file, storage.secrets);
    expect((await relaunched.placeFor('host1', { kind: 'topic', topicId: 'topic1' }))?.tab).toEqual(phone);

    const saved = JSON.parse(storage.written());
    delete saved.places[0].tab.window;
    const older = fakeStorage(JSON.stringify(saved));
    const olderStore = createHostStore(older.file, older.secrets);
    expect((await olderStore.placeFor('host1', { kind: 'topic', topicId: 'topic1' }))?.tab).toEqual({ ...phone, window: '@2' });

    saved.places[0].window = null;
    const homeless = fakeStorage(JSON.stringify(saved));
    expect((await createHostStore(homeless.file, homeless.secrets).placeFor('host1', { kind: 'topic', topicId: 'topic1' }))?.tab).toBeNull();
  });

  it('reads the Topic Places of an older build as Topic Places, and writes them back as Places', async () => {
    const { owner: _owner, ...rest } = place();
    const storage = fakeStorage(JSON.stringify({ hosts: [], topicPlaces: [{ ...rest, topicId: 'topic1' }] }));
    const store = createHostStore(storage.file, storage.secrets);

    expect(await store.placeFor('host1', { kind: 'topic', topicId: 'topic1' })).toEqual(place());
    await store.rememberPlace(sessionPlace());

    const written = JSON.parse(storage.written());
    expect(written.topicPlaces).toBeUndefined();
    expect(written.places).toEqual([place(), sessionPlace()]);
  });

  it('drops a bad entry and keeps the rest of the records', async () => {
    const good = place();
    const { owner: _owner, ...legacy } = good;
    const { file, secrets } = fakeStorage(JSON.stringify({
      hosts: [],
      lastPlace: { hostId: 'host1', session: 'work', topicId: 'topic1' },
      places: [
        good,
        { ...good, owner: { kind: 'topic', topicId: 'no window id' }, window: { index: 1, name: 'editor' } },
        { ...good, owner: { kind: 'topic', topicId: 'bad tab' }, tab: { url: 'http://a.ts.net/', page: 'http://a.ts.net/', scrollY: 'top' } },
        { ...good, session: '' },
        { ...good, owner: { kind: 'session', session: 'other' } },
        { ...good, owner: { kind: 'window', id: '@2' } },
        'not a place',
      ],
      topicPlaces: [
        { ...legacy, topicId: 'legacy' },
        { ...legacy, topicId: '' },
        { ...legacy, topicId: 'legacy bad pane', pane: 7 },
        'not a place',
      ],
    }));

    const records = await createHostStore(file, secrets).load();
    expect(records.places).toEqual([good, place({ owner: { kind: 'topic', topicId: 'legacy' } })]);
    expect(records.lastPlace).toEqual({ hostId: 'host1', session: 'work', topicId: 'topic1' });
  });

  it('goes with its Host, of both kinds, and stays through a Disconnect', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const kept = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'hunter2' });
    const removed = await store.saveHost({ host: { ...HOST, displayName: 'Other' }, identity: IDENTITY, credential: 'x' });
    await store.rememberPlace(place({ hostId: kept.id }));
    await store.rememberPlace(sessionPlace({ hostId: kept.id }));
    await store.rememberPlace(place({ hostId: removed.id }));
    await store.rememberPlace(sessionPlace({ hostId: removed.id }));

    await store.forgetLastPlace();
    await store.removeHost(removed.id);

    expect((await store.load()).places).toEqual([place({ hostId: kept.id }), sessionPlace({ hostId: kept.id })]);
  });

  it('prunes the Session Places of Sessions the Host no longer has, and keeps Topic Places and other Hosts', async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    const notes = sessionPlace({ owner: { kind: 'session', session: 'notes' }, session: 'notes' });
    const killed = sessionPlace({ owner: { kind: 'session', session: 'killed' }, session: 'killed' });
    const elsewhere = sessionPlace({ hostId: 'host2', owner: { kind: 'session', session: 'killed' }, session: 'killed' });
    const topic = place({ session: 'killed' });
    for (const each of [sessionPlace(), notes, killed, elsewhere, topic]) await store.rememberPlace(each);

    await store.pruneSessionPlaces('host1', new Set(['work', 'notes']), readLater);

    expect((await store.load()).places).toEqual([sessionPlace(), notes, elsewhere, topic]);
  });

  it('keeps a Session Place written at or after the read, whose Session the read was too early to see', async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    const readAt = new Date('2026-11-15T10:00:00.000Z');
    const before = sessionPlace({ owner: { kind: 'session', session: 'old' }, session: 'old', at: '2026-11-15T09:59:59.999Z' });
    const same = sessionPlace({ owner: { kind: 'session', session: 'same' }, session: 'same', at: '2026-11-15T10:00:00.000Z' });
    const after = sessionPlace({ owner: { kind: 'session', session: 'new' }, session: 'new', at: '2026-11-15T10:00:00.001Z' });
    for (const each of [before, same, after]) await store.rememberPlace(each);

    await store.pruneSessionPlaces('host1', new Set(['work']), readAt);

    expect((await store.load()).places).toEqual([same, after]);
  });

  it('writes nothing when a prune finds nothing to delete', async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    await store.rememberPlace(sessionPlace());
    const before = storage.written();
    let writes = 0;
    const counted = createHostStore({ read: storage.file.read, write: async (next) => { writes += 1; await storage.file.write(next); } }, storage.secrets);

    await counted.pruneSessionPlaces('host1', new Set(['work']), readLater);

    expect(writes).toBe(0);
    expect(storage.written()).toBe(before);
  });

  it('loses no change when two run at once', async () => {
    // A file whose reads and writes take turns with other work, as the device's do.
    let contents: string | null = null;
    const slow: JsonFile = {
      read: async () => { await Promise.resolve(); return contents; },
      write: async (next) => { await Promise.resolve(); contents = next; },
    };
    const store = createHostStore(slow, fakeStorage().secrets);
    const gone = sessionPlace({ owner: { kind: 'session', session: 'gone' }, session: 'gone' });
    await store.rememberPlace(gone);

    await Promise.all([store.pruneSessionPlaces('host1', new Set(['work']), readLater), store.rememberPlace(sessionPlace())]);

    expect((await store.load()).places).toEqual([sessionPlace()]);
  });
});

describe('Phone Tabs', () => {
  const phoneTab = (over: Partial<PhoneTab> = {}): PhoneTab => ({
    hostId: 'host1',
    owner: { kind: 'topic', topicId: 'topic1' },
    window: '@2',
    url: 'http://127.0.0.1:3000/',
    page: 'http://127.0.0.1:3000/',
    title: '',
    scrollY: 0,
    at: '2026-11-15T10:00:00.000Z',
    ...over,
  });
  const readLater = new Date('2026-11-15T11:00:00.000Z');

  it('keeps each in the order it opened, reads it back after a relaunch, and moves the page and scroll of one', async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    await store.rememberPhoneTab(phoneTab());
    await store.rememberPhoneTab(phoneTab({ url: 'http://127.0.0.1:3000/b' }));
    await store.rememberPhoneTab(phoneTab({ hostId: 'host2' }));
    await store.rememberPhoneTab(phoneTab({ page: 'http://127.0.0.1:3000/docs', scrollY: 420, at: '2026-11-15T10:30:00.000Z' }));

    const relaunched = createHostStore(fakeStorage(storage.written()).file, storage.secrets);
    expect(await relaunched.phoneTabsFor('host1')).toEqual([
      phoneTab({ page: 'http://127.0.0.1:3000/docs', scrollY: 420 }),
      phoneTab({ url: 'http://127.0.0.1:3000/b' }),
    ]);
  });

  it('is another Phone Tab for another owner or another Window', async () => {
    const store = createHostStore(fakeStorage().file, fakeStorage().secrets);
    for (const each of [phoneTab(), phoneTab({ window: '@3' }), phoneTab({ owner: { kind: 'session', session: 'work' } })]) {
      await store.rememberPhoneTab(each);
    }
    expect(await store.phoneTabsFor('host1')).toHaveLength(3);
  });

  it('forgets one at Close Page, and no other', async () => {
    const store = createHostStore(fakeStorage().file, fakeStorage().secrets);
    const other = phoneTab({ window: '@3' });
    await store.rememberPhoneTab(phoneTab());
    await store.rememberPhoneTab(other);

    await store.forgetPhoneTab(phoneTab());

    expect(await store.phoneTabsFor('host1')).toEqual([other]);
  });

  it('prunes the Phone Tabs of Windows that a Listing no longer has, keeps a newer one and other Hosts', async () => {
    const store = createHostStore(fakeStorage().file, fakeStorage().secrets);
    const gone = phoneTab({ window: '@9' });
    const kept = phoneTab();
    const newer = phoneTab({ window: '@8', at: '2026-11-15T11:00:00.000Z' });
    const elsewhere = phoneTab({ hostId: 'host2', window: '@9' });
    for (const each of [gone, kept, newer, elsewhere]) await store.rememberPhoneTab(each);

    await store.prunePhoneTabs('host1', new Set(['@2']), readLater);

    expect(await store.phoneTabsFor('host1')).toEqual([kept, newer]);
    expect(await store.phoneTabsFor('host2')).toEqual([elsewhere]);
  });

  it('goes with its Host', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const kept = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });
    const removed = await store.saveHost({ host: { ...HOST, displayName: 'Other' }, identity: IDENTITY, credential: 'x' });
    await store.rememberPhoneTab(phoneTab({ hostId: kept.id }));
    await store.rememberPhoneTab(phoneTab({ hostId: removed.id }));

    await store.removeHost(removed.id);

    expect((await store.load()).phoneTabs).toEqual([phoneTab({ hostId: kept.id })]);
  });

  it('holds what it last read or wrote in memory, for a chooser that renders with no read of the file', async () => {
    const storage = fakeStorage(JSON.stringify({ phoneTabs: [phoneTab()] }));
    const store = createHostStore(storage.file, storage.secrets);
    const heard = jest.fn();
    store.subscribePageRecords(heard);
    expect(store.pageRecords()).toBeNull();

    await store.load();
    expect(store.pageRecords()?.phoneTabs).toEqual([phoneTab()]);

    await store.rememberPhoneTab(phoneTab({ window: '@3' }));
    expect(store.pageRecords()?.phoneTabs).toEqual([phoneTab(), phoneTab({ window: '@3' })]);
    await store.rememberPageTitle('host1', [matchKey('http://127.0.0.1:3000/')], 'Vite');
    expect(store.pageRecords()?.pageTitles).toEqual([{ hostId: 'host1', key: matchKey('http://127.0.0.1:3000/'), title: 'Vite' }]);
    await store.forgetPhoneTab(phoneTab());
    expect(store.pageRecords()?.phoneTabs).toEqual([phoneTab({ window: '@3' })]);
    expect(heard).toHaveBeenCalledTimes(4);
  });

  it('keeps the same records in memory, and tells no one, when a write changes no page', async () => {
    const storage = fakeStorage(JSON.stringify({ phoneTabs: [phoneTab()] }));
    const store = createHostStore(storage.file, storage.secrets);
    await store.load();
    const before = store.pageRecords();
    const heard = jest.fn();
    store.subscribePageRecords(heard);

    await store.rememberLastPlace({ hostId: 'host1', session: 'work', topicId: null });
    await store.load();

    expect(store.pageRecords()).toBe(before);
    expect(heard).not.toHaveBeenCalled();
  });

  it('reads a record of an older build, which has no title, with an empty one', async () => {
    const { title: _title, ...older } = phoneTab();
    const { file, secrets } = fakeStorage(JSON.stringify({ phoneTabs: [older] }));

    expect((await createHostStore(file, secrets).load()).phoneTabs).toEqual([phoneTab()]);
  });

  it('keeps the title that the Web View wrote with a Phone Tab', async () => {
    const store = createHostStore(fakeStorage().file, fakeStorage().secrets);
    await store.rememberPhoneTab(phoneTab());
    await store.rememberPhoneTab(phoneTab({ title: 'Vite + React + TS' }));

    expect(await store.phoneTabsFor('host1')).toEqual([phoneTab({ title: 'Vite + React + TS' })]);
  });

  it('drops a bad entry and keeps the rest', async () => {
    const good = phoneTab();
    const { file, secrets } = fakeStorage(JSON.stringify({
      phoneTabs: [good, { ...good, window: '' }, { ...good, scrollY: 'top' }, { ...good, owner: { kind: 'window' } }, 'not a tab'],
    }));

    expect((await createHostStore(file, secrets).load()).phoneTabs).toEqual([good]);
  });
});

describe('page titles', () => {
  const key = (url: string) => matchKey(url);

  it('keeps the latest title of each page of a Host, after a relaunch, and none for another Host', async () => {
    const storage = fakeStorage();
    const store = createHostStore(storage.file, storage.secrets);
    await store.rememberPageTitle('host1', [key('https://github.com/a/')], 'Old');
    await store.rememberPageTitle('host1', [key('https://github.com/a'), key('https://github.com/b')], 'New');
    await store.rememberPageTitle('host2', [key('https://github.com/a')], 'Elsewhere');

    const relaunched = createHostStore(fakeStorage(storage.written()).file, storage.secrets);
    expect(await relaunched.pageTitlesFor('host1')).toEqual(new Map([[key('https://github.com/a'), 'New'], [key('https://github.com/b'), 'New']]));
    expect(await relaunched.pageTitlesFor('host2')).toEqual(new Map([[key('https://github.com/a'), 'Elsewhere']]));
  });

  it('keeps no empty title', async () => {
    const store = createHostStore(fakeStorage().file, fakeStorage().secrets);
    await store.rememberPageTitle('host1', [key('https://a.dev/')], 'A');
    await store.rememberPageTitle('host1', [key('https://a.dev/')], '');

    expect((await store.pageTitlesFor('host1')).get(key('https://a.dev/'))).toBe('A');
  });

  it('keeps the 500 most recent of a Host and leaves the other Hosts alone', async () => {
    const store = createHostStore(fakeStorage().file, fakeStorage().secrets);
    await store.rememberPageTitle('host2', [key('https://other.dev/')], 'Other');
    for (let index = 0; index < 502; index += 1) await store.rememberPageTitle('host1', [key(`https://a.dev/${index}`)], `Page ${index}`);
    await store.rememberPageTitle('host1', [key('https://a.dev/2')], 'Page 2 again');
    await store.rememberPageTitle('host1', [key('https://a.dev/502')], 'Page 502');

    const titles = await store.pageTitlesFor('host1');
    expect(titles.size).toBe(500);
    expect(titles.has(key('https://a.dev/0'))).toBe(false);
    expect(titles.has(key('https://a.dev/1'))).toBe(false);
    expect(titles.has(key('https://a.dev/3'))).toBe(false);
    expect(titles.get(key('https://a.dev/2'))).toBe('Page 2 again');
    expect(titles.get(key('https://a.dev/501'))).toBe('Page 501');
    expect((await store.pageTitlesFor('host2')).size).toBe(1);
  });

  it('goes with its Host', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const removed = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });
    await store.rememberPageTitle(removed.id, [key('https://a.dev/')], 'A');

    await store.removeHost(removed.id);

    expect((await store.load()).pageTitles).toEqual([]);
  });

  it('drops a bad entry and keeps the rest', async () => {
    const good = { hostId: 'host1', key: 'https://a.dev', title: 'A' };
    const { file, secrets } = fakeStorage(JSON.stringify({ pageTitles: [good, { ...good, title: '' }, { ...good, hostId: 7 }, 'not a title'] }));

    expect((await createHostStore(file, secrets).load()).pageTitles).toEqual([good]);
  });
});

describe('saved Listings', () => {
  const listing = (hostId: string, label: string, at: number) => ({
    hostId,
    snapshot: parseEnvironment(snapshotPush({ topics: [{ id: 't', label, benched: false }], sessions: [{ id: '$1', name: 'work', topic: 't' }] })),
    at,
  });

  it('comes back after a relaunch, one per Host, the newest replacing the older', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const one = (await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' })).id;
    const two = (await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' })).id;
    await store.saveListing(listing(one, 'Old', 1));
    await store.saveListing(listing(two, 'Other', 2));
    await store.saveListing(listing(one, 'New', 3));

    const relaunched = createHostStore(file, secrets, ids());
    expect(await relaunched.listingFor(one)).toEqual(listing(one, 'New', 3));
    expect(await relaunched.listingFor(two)).toEqual(listing(two, 'Other', 2));
    expect(await relaunched.listingFor('host3')).toBeNull();
    expect((await relaunched.load()).listings).toHaveLength(2);
  });

  it('is not saved for a Host that is no longer saved', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const removed = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });
    await store.removeHost(removed.id);

    await store.saveListing(listing(removed.id, 'Late push', 1));

    expect(await store.listingFor(removed.id)).toBeNull();
  });

  it('goes with its Host', async () => {
    const { file, secrets } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const removed = await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' });
    const other = (await store.saveHost({ host: HOST, identity: IDENTITY, credential: 'x' })).id;
    await store.saveListing(listing(removed.id, 'Gone', 1));
    await store.saveListing(listing(other, 'Stays', 2));

    await store.removeHost(removed.id);

    expect(await store.listingFor(removed.id)).toBeNull();
    expect(await store.listingFor(other)).not.toBeNull();
  });

  it('drops a bad entry and keeps the rest', async () => {
    const good = JSON.parse(JSON.stringify({ ...listing('host1', 'Good', 5), snapshot: snapshotPush() }));
    const { file, secrets } = fakeStorage(JSON.stringify({
      listings: [good, { ...good, hostId: 'host2', snapshot: { nonsense: true } }, { ...good, hostId: 'host3', at: 'now' }, 'not a listing'],
    }));

    expect((await createHostStore(file, secrets).load()).listings.map((entry) => entry.hostId)).toEqual(['host1']);
  });
});

describe('turning a Host off', () => {
  async function twoHosts(initial: string | null = null) {
    const { file, secrets, written } = fakeStorage(initial);
    const store = createHostStore(file, secrets, ids());
    const dev = await store.saveHost({ host: { ...HOST, displayName: 'Dev' }, identity: IDENTITY, credential: 'x' });
    const other = await store.saveHost({ host: { ...HOST, displayName: 'Other' }, identity: IDENTITY, credential: 'x' });
    return { store, dev, other, written };
  }

  it('keeps the Host in the list and flags it, and turning it on takes the flag away', async () => {
    const { store, dev, written } = await twoHosts();

    await store.setHostDisabled(dev.id, true);
    expect((await store.load()).hosts.map((host) => [host.displayName, host.disabled])).toEqual([['Dev', true], ['Other', undefined]]);

    await store.setHostDisabled(dev.id, false);
    expect((await store.load()).hosts.map((host) => host.disabled)).toEqual([undefined, undefined]);
    expect(written()).not.toContain('disabled');
  });

  it('reads a file from before Hosts could be turned off as all on, and reads only `true` as off', async () => {
    const { store, dev } = await twoHosts();
    await store.setHostDisabled(dev.id, true);
    const onDisk = JSON.parse(JSON.stringify((await store.load()))) as { hosts: Record<string, unknown>[] };
    delete onDisk.hosts[0]!.disabled;
    onDisk.hosts[1]!.disabled = 'yes';

    const reread = createHostStore(fakeStorage(JSON.stringify(onDisk)).file, fakeStorage().secrets);
    expect((await reread.load()).hosts.map((host) => host.disabled)).toEqual([undefined, undefined]);
  });

  it('stays off when the Host is edited, and goes when the Host is removed', async () => {
    const { store, dev } = await twoHosts();
    await store.setHostDisabled(dev.id, true);

    await store.saveHost({ host: { ...HOST, id: dev.id, displayName: 'Dev renamed' }, identity: { ...IDENTITY, id: dev.identityId }, credential: '' });
    expect((await store.load()).hosts[0]).toMatchObject({ displayName: 'Dev renamed', disabled: true });

    await store.removeHost(dev.id);
    expect((await store.load()).hosts.map((host) => host.displayName)).toEqual(['Other']);
  });

  it('saves no Listing of a Host that is off', async () => {
    const { store, dev } = await twoHosts();
    await store.setHostDisabled(dev.id, true);

    await store.saveListing({ hostId: dev.id, snapshot: parseEnvironment(snapshotPush()), at: 1 });

    expect(await store.listingFor(dev.id)).toBeNull();
  });
});

describe('hiding a Host on Home', () => {
  async function twoHosts() {
    const { file, secrets } = fakeStorage(null);
    const store = createHostStore(file, secrets, ids());
    const dev = await store.saveHost({ host: { ...HOST, displayName: 'Dev' }, identity: IDENTITY, credential: 'x' });
    const other = await store.saveHost({ host: { ...HOST, displayName: 'Other' }, identity: IDENTITY, credential: 'x' });
    return { store, dev, other };
  }

  it('flags the Host and keeps it on; showing it again takes the flag away', async () => {
    const { store, dev } = await twoHosts();

    await store.setHostHidden(dev.id, true);
    expect((await store.load()).hosts.map((host) => [host.displayName, host.hidden, host.disabled])).toEqual([['Dev', true, undefined], ['Other', undefined, undefined]]);
    expect(shownHosts(await store.load()).map((host) => host.displayName)).toEqual(['Other']);

    await store.setHostHidden(dev.id, false);
    expect(shownHosts(await store.load()).map((host) => host.displayName)).toEqual(['Dev', 'Other']);
  });

  it('stays hidden when the Host is edited, and reads only `true` as hidden', async () => {
    const { store, dev } = await twoHosts();
    await store.setHostHidden(dev.id, true);

    await store.saveHost({ host: { ...HOST, id: dev.id, displayName: 'Dev renamed' }, identity: { ...IDENTITY, id: dev.identityId }, credential: '' });
    expect((await store.load()).hosts[0]).toMatchObject({ displayName: 'Dev renamed', hidden: true });

    const onDisk = JSON.parse(JSON.stringify(await store.load())) as { hosts: Record<string, unknown>[] };
    onDisk.hosts[0]!.hidden = 'yes';
    const reread = createHostStore(fakeStorage(JSON.stringify(onDisk)).file, fakeStorage().secrets);
    expect((await reread.load()).hosts.map((host) => host.hidden)).toEqual([undefined, undefined]);
  });
});

describe("a Host's colour", () => {
  const colours = async (store: ReturnType<typeof createHostStore>) => Object.fromEntries((await store.load()).hosts.map((host) => [host.displayName, host.colour]));
  async function threeHosts() {
    const { file, secrets, written } = fakeStorage();
    const store = createHostStore(file, secrets, ids());
    const add = (displayName: string) => store.saveHost({ host: { ...HOST, displayName }, identity: IDENTITY, credential: 'x' });
    return { store, written, add, first: await add('A'), second: await add('B'), third: await add('C') };
  }

  it('is stored when the Host is added: the first palette colour that no other Host has', async () => {
    const { store, first, third, add } = await threeHosts();
    expect(await colours(store)).toEqual({ A: 'blue', B: 'orange', C: 'green' });

    await store.removeHost(first.id);
    expect((await add('D')).colour).toBe('blue');
    expect(third.colour).toBe('green');
  });

  it('changes only by a pick, and an edit of the other fields keeps it', async () => {
    const { store, second } = await threeHosts();
    await store.saveHost({ host: { ...second, colour: 'red' }, identity: IDENTITY, credential: '' });
    expect(await colours(store)).toEqual({ A: 'blue', B: 'red', C: 'green' });

    const { colour: _, ...unpicked } = second;
    await store.saveHost({ host: { ...unpicked, displayName: 'B renamed' }, identity: IDENTITY, credential: '' });
    expect(await colours(store)).toEqual({ A: 'blue', 'B renamed': 'red', C: 'green' });
  });

  it('does not change on another Host when a Host is removed, moved, or picks a colour', async () => {
    const { store, first, second, third } = await threeHosts();
    await store.removeHost(first.id);
    expect(await colours(store)).toEqual({ B: 'orange', C: 'green' });

    await store.reorderHosts([third.id, second.id]);
    expect(await colours(store)).toEqual({ B: 'orange', C: 'green' });

    await store.saveHost({ host: { ...third, colour: 'orange' }, identity: IDENTITY, credential: '' });
    expect(await colours(store)).toEqual({ B: 'orange', C: 'orange' });
  });

  it('is given once to a Host saved before colours were stored, in the saved order, and then stays', async () => {
    const old = (id: string, over: object = {}) => ({ id, displayName: id, address: 'h', port: 22, identityId: 'i', ...over });
    const { file, secrets, written } = fakeStorage(JSON.stringify({ hosts: [old('a'), old('b', { colour: 'blue' }), old('c', { colour: 'mauve' }), old('d')] }));
    const store = createHostStore(file, secrets, ids());

    expect((await store.load()).hosts.map((host) => host.colour)).toEqual(['orange', 'blue', 'green', 'purple']);
    expect((JSON.parse(written()) as { hosts: { colour: string }[] }).hosts.map((host) => host.colour)).toEqual(['orange', 'blue', 'green', 'purple']);

    await store.removeHost('a');
    expect((await store.load()).hosts.map((host) => host.colour)).toEqual(['blue', 'green', 'purple']);
  });

  it('still loads when the save of the given colours fails, and gives the same colours at the next load', async () => {
    const old = (id: string) => ({ id, displayName: id, address: 'h', port: 22, identityId: 'i' });
    const before = JSON.stringify({ hosts: [old('a'), old('b')] });
    const { file, secrets, written } = fakeStorage(before);
    const failing: JsonFile = { read: file.read, write: async () => { throw new Error('disk full'); } };

    expect((await createHostStore(failing, secrets, ids()).load()).hosts.map((host) => host.colour)).toEqual(['blue', 'orange']);
    expect(written()).toBe(before);
    expect((await createHostStore(file, secrets, ids()).load()).hosts.map((host) => host.colour)).toEqual(['blue', 'orange']);
  });

  it('does not write over a colour this version does not know, which a newer version saved', async () => {
    const saved = JSON.stringify({ hosts: [{ id: 'a', displayName: 'a', address: 'h', port: 22, identityId: 'i', colour: 'cyan' }] });
    const { file, secrets, written } = fakeStorage(saved);

    expect((await createHostStore(file, secrets, ids()).load()).hosts.map((host) => host.colour)).toEqual(['blue']);
    expect(written()).toBe(saved);
  });
});
