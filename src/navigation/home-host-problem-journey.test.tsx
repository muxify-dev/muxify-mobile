import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that cannot be reached keeps its last rows on Home, dimmed, and says so in its own header (D3). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('keeps its saved rows, with its problem and Try again in its header, while the other Host is live', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Down Host' }],
    unreachable: ['Down Host'],
    servers: ['Down Host'],
    listings: SAVED,
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));

  await app.waitFor('Topic Alpha');
  await app.waitFor('Topic Cached');
  await app.waitFor('Could not reach Down Host');
  // One Try again, in the header: no Banner covers Home, and Dev Host has none.
  expect(app.shows('Try Down Host again')).toBe(true);
  expect(app.shows('Try Dev Host again')).toBe(false);
  expect(app.shows('notice-blocker')).toBe(false);
  expect(app.shows('Could not reach Dev Host')).toBe(false);

  app.ssh.down.delete('Down Host');
  await app.press('Try Down Host again');
  await app.pushSnapshot(snapshotPush({ topics: [topic('c', 'Cached'), topic('d', 'Fresh')] }), 'Down Host');
  await app.waitFor('Topic Fresh');
  expect(app.shows('Could not reach Down Host')).toBe(false);
  expect(app.shows('Try Down Host again')).toBe(false);
});
