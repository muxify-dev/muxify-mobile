import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Home with two Hosts: each Host's Board in its own section, in the Settings
 * order, one Board | Sessions control for both, and a Host that cannot be
 * reached keeping its last rows, dimmed, with Try again in its own header.
 */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

it('shows each Host\'s Board in its own section, and the Sessions view switches both', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')], sessions: [{ id: '$0', name: 'dev-session' }] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')], sessions: [{ id: '$1', name: 'second-session' }] }), 'Second Host');

  await app.waitFor('Topic Alpha');
  await app.waitFor('Topic Beta');
  expect(app.order(['Topic Beta', 'Collapse Second Host', 'Topic Alpha', 'Collapse Dev Host'])).toEqual([
    'Collapse Dev Host', 'Topic Alpha', 'Collapse Second Host', 'Topic Beta',
  ]);

  await app.select('Home view', 'sessions');
  await app.waitFor('Session dev-session');
  await app.waitFor('Session second-session');
  expect(app.shows('Topic Alpha')).toBe(false);
  expect(app.shows('Topic Beta')).toBe(false);
  expect(app.order(['Session second-session', 'Session dev-session'])).toEqual(['Session dev-session', 'Session second-session']);
});
