import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that cannot be reached keeps its last rows on Home, dimmed, with the state in their icon slot and in the bar's status button, and no row of the list says it (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('keeps its saved rows, with its problem and Try again in the status button, while the other Host is live', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Down Host' }],
    unreachable: ['Down Host'],
    servers: ['Down Host'],
    listings: SAVED,
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));

  await app.waitFor('Topic Alpha');
  await app.waitFor('Topic Cached');
  await app.waitFor('Host status');
  // The cards of Down Host say the state in their menu: no line moves the list, no Banner covers Home, and Dev Host has none.
  expect(app.shows('Try Down Host again')).toBe(true);
  expect(app.shows('Try Dev Host again')).toBe(false);
  expect(app.shows('notice-blocker')).toBe(false);
  expect(await app.symbolsIn('Topic Cached')).toContain('exclamationmark.triangle.fill');
  expect(await app.symbolsIn('Topic Alpha')).not.toContain('exclamationmark.triangle.fill');
  expect(app.shows('Could not reach Down Host')).toBe(false);

  app.ssh.down.delete('Down Host');
  await app.pressIn('Host status', 'Could not reach Down Host · Try again');
  await app.pushSnapshot(snapshotPush({ topics: [topic('c', 'Cached'), topic('d', 'Fresh')] }), 'Down Host');
  await app.waitFor('Topic Fresh');
  expect(app.shows('Host status')).toBe(false);
  expect(app.shows('Try Down Host again')).toBe(false);
});
