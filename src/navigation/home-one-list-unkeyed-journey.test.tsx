import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A Host that sends no sort keys is one block after the cards of the Hosts
 * that do, and its cards move among themselves with move_card (ADR 0082).
 */

it('puts the Host with no keys at the end of the list and moves its cards among themselves', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Keyed Host' }, { displayName: 'Plain Host' }], servers: ['Plain Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [{ id: 'a', label: 'Alpha', benched: false, sortKey: '5' }, { id: 'c', label: 'Gamma', benched: false, sortKey: '8' }], lineKey: '9' }));
  await app.pushSnapshot(snapshotPush({ topics: [{ id: 'b', label: 'Beta', benched: false }, { id: 'd', label: 'Delta', benched: false }] }), 'Plain Host');
  await app.waitFor('Topic Gamma');
  await app.waitFor('Topic Delta');

  expect(app.order(['Topic Delta', 'Topic Beta', 'Topic Gamma', 'Topic Alpha'])).toEqual(['Topic Alpha', 'Topic Gamma', 'Topic Beta', 'Topic Delta']);

  // A card with no key has no place among cards that have one: only the cards of its own Host take it.
  await app.pressInRowMenu('Topic Delta', 'Move…');
  expect(app.shows('Move above Beta')).toBe(true);
  expect(app.shows('Move below Gamma')).toBe(false);
  await app.press('Move above Beta');

  expect(app.hostServer.writes()).toEqual([]);
  expect(app.hostServers['Plain Host']!.writes().map((write) => write.command)).toEqual([
    { move_card: { move: { before: { card: { topic: { ref: { id: 'b' } } } } } } },
  ]);
});
