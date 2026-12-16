import { deviceHostStore } from '@/storage/device-store';
import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A cold start with the last run's Listing on disk and a Host that has not
 * answered yet: the Host Screen draws that run's Topics at once, and the
 * Host's own push replaces them.
 */

const SAVED = { id: 'saved', label: 'Saved Topic', benched: false };
const LIVE = { id: 'live', label: 'Live Topic', benched: false };

it('shows the saved Topics before the Host answers, then the live ones, and saves them', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    listings: [{ host: 'Dev Host', snapshot: snapshotPush({ topics: [SAVED] }) }],
  });
  app.hostServer.streams.snapshot = [];

  await app.press('Host Dev Host');
  await app.waitFor('Topic Saved Topic');
  expect(app.shows('Topic Live Topic')).toBe(false);

  await app.pushSnapshot(snapshotPush({ topics: [LIVE] }));
  await app.waitFor('Topic Live Topic');
  expect(app.shows('Topic Saved Topic')).toBe(false);

  // The push is saved for the next cold start.
  const saved = await deviceHostStore().listingFor(app.hosts[0]!.id);
  expect(saved?.snapshot.unpinned.above.map((card) => (card.kind === 'topic' ? card.topic.label : ''))).toEqual(['Live Topic']);
});
