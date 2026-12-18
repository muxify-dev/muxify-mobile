import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Home with two Hosts: the Board is one list with no Host headers, sorted by
 * the key each Host gives its cards, and one Board | Sessions control for both
 * (ADR 0082). A Host with no keys is one block after the others.
 */

const topic = (id: string, label: string, sortKey?: string) => ({ id, label, benched: false, ...(sortKey ? { sortKey } : {}) });

it('shows the Topics of both Hosts as one list sorted by their keys, and the Sessions view switches both', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha', '3'), topic('c', 'Gamma', '7')], sessions: [{ id: '$0', name: 'dev-session' }] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta', '5'), topic('d', 'Delta', '2')], sessions: [{ id: '$1', name: 'second-session' }] }), 'Second Host');

  await app.waitFor('Topic Gamma');
  await app.waitFor('Topic Delta');
  expect(app.order(['Topic Gamma', 'Topic Beta', 'Topic Alpha', 'Topic Delta'])).toEqual(['Topic Delta', 'Topic Alpha', 'Topic Beta', 'Topic Gamma']);
  expect(app.shows('Collapse Dev Host')).toBe(false);
  expect(app.shows('Collapse Second Host')).toBe(false);

  await app.select('Home view', 'sessions');
  await app.waitFor('Session dev-session');
  await app.waitFor('Session second-session');
  expect(app.shows('Topic Alpha')).toBe(false);
  expect(app.shows('Topic Beta')).toBe(false);
  expect(app.order(['Session second-session', 'Session dev-session'])).toEqual(['Session dev-session', 'Session second-session']);
});
