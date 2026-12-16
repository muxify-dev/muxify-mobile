import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Home with one Host, as `e2e/home.ad` walked it on the simulator: Home shows
 * the Host's Board and Sessions in its section, with no visit to a Host Screen.
 */

it("shows the Host's Board on Home, and its Sessions under the Sessions view", async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  await app.pushSnapshot(snapshotPush({
    topics: [{ id: 'a', label: 'Alpha', benched: false }],
    sessions: [{ id: '$0', name: 'dev-session' }],
  }));

  await app.waitFor('Collapse Dev Host');
  await app.waitFor('Topic Alpha');
  expect(app.pathname()).toBe('/');
  expect(app.shows('Session dev-session')).toBe(false);

  await app.select('Home view', 'sessions');
  await app.waitFor('Session dev-session');
  expect(app.shows('Topic Alpha')).toBe(false);
  expect(app.pathname()).toBe('/');
});
