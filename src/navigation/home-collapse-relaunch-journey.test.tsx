import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A Host collapsed on an earlier run stays collapsed on a cold start: its
 * header says what was last known, its rows are hidden, and no Connection is
 * dialled for it, while the other Host is read as usual.
 */

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('opens with a collapsed Host still collapsed and not dialled', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }],
    servers: ['Second Host'],
    settings: ([dev]) => ({ collapsedHosts: [dev!.id], homeTab: 'sessions' }),
    listings: [{ host: 'Dev Host', snapshot: snapshotPush({ topics: [topic('a', 'Alpha')] }), at: Date.now() - 3 * 3600_000 }],
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')], sessions: [{ id: '$1', name: 'beta-session' }] }), 'Second Host');

  await app.waitFor('Session beta-session');
  await app.waitFor('Expand Dev Host');
  expect(app.shows('Session alpha-session')).toBe(false);
  await app.waitFor('Not updated · 3 hr ago');
  expect(app.shows('Try Dev Host again')).toBe(false);
  expect(app.ssh.dialed.map((host) => host.displayName)).toEqual(['Second Host']);
});
