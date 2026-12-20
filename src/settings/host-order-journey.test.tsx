import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

/**
 * The Host order across Home and the Hosts page, but for the drag itself, which
 * `e2e/hosts.sh` makes on the simulator: a Host dropped in Settings › Hosts puts
 * that order on Home, and ＋ in the Hosts page's bar opens the Host form.
 */

const HOSTS = ['Dev Host', 'Second Host', 'Down Host'];
const SESSIONS = ['Session dev', 'Session second', 'Session down'];

it('shows the Hosts on Home in the order that Settings sets', async () => {
  const app = await mountApp({ hosts: HOSTS.map((displayName) => ({ displayName })), servers: ['Second Host', 'Down Host'], settings: { homeTab: 'sessions' } });
  // One Session of each Host, all with the same activity: the Host order breaks the tie.
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$0', name: 'dev' }] }));
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'second' }] }), 'Second Host');
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$2', name: 'down' }] }), 'Down Host');

  await app.waitFor('Session down');
  expect(app.order(SESSIONS)).toEqual(['Session dev', 'Session second', 'Session down']);

  await app.press('Settings');
  expect(app.pathname()).toBe('/settings');
  expect(await app.spokenValueOf('Hosts')).toBe('3');
  await app.press('Hosts');
  expect(app.pathname()).toBe('/hosts');
  await app.waitFor('Down Host');
  expect(app.order(HOSTS)).toEqual(['Dev Host', 'Second Host', 'Down Host']);
  await app.drag('Dev Host', 'Down Host');
  expect(app.order(HOSTS)).toEqual(['Second Host', 'Down Host', 'Dev Host']);

  await app.back();
  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Session dev');
  expect(app.order(SESSIONS)).toEqual(['Session second', 'Session down', 'Session dev']);

  await app.press('Settings');
  await app.press('Hosts');
  await app.press('Add Host');
  expect(app.pathname()).toBe('/host-form');
  await app.waitFor('New Host');
});
