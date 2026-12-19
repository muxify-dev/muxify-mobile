import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

/**
 * The Host order across Home and Settings, but for the drag itself, which
 * `e2e/hosts.sh` makes on the simulator: Home's ⋯ menu has a submenu for each saved Host in their
 * order, a Host dropped in Settings → Hosts puts that order on Home, and ＋
 * Add opens the Host form.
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
  await app.waitFor('Down Host');
  expect(app.order(HOSTS)).toEqual(['Dev Host', 'Second Host', 'Down Host']);
  // A row names its colour for VoiceOver, and a drag does not change it.
  expect(app.order(['Dev Host, blue', 'Second Host, orange', 'Down Host, green'])).toEqual(['Dev Host, blue', 'Second Host, orange', 'Down Host, green']);
  await app.drag('Dev Host', 'Down Host');
  expect(app.order(HOSTS)).toEqual(['Second Host', 'Down Host', 'Dev Host']);
  expect(app.order(['Dev Host, blue', 'Second Host, orange', 'Down Host, green'])).toEqual(['Second Host, orange', 'Down Host, green', 'Dev Host, blue']);

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Session dev');
  expect(app.order(SESSIONS)).toEqual(['Session second', 'Session down', 'Session dev']);

  await app.press('Settings');
  await app.press('Add Host');
  expect(app.pathname()).toBe('/host-form');
  await app.waitFor('New Host');
});
