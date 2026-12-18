import { mountApp } from '@/test-support/whole-app';

/**
 * A cold start with Reconnect on start off, as `e2e/reconnect-off.ad` walked
 * it on the simulator: a Last Place is saved, and the app opens Home all the
 * same, with no Connection Screen and no visit to the Last Place.
 */

it('opens Home on a cold start with Reconnect on start off, though a Last Place is saved', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: false, homeTab: 'sessions' },
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect' },
  });

  await app.waitFor('Settings');
  await app.waitFor('Collapse Dev Host');
  // absence: the cold start must not go on to the Last Place.
  await app.idle(3000);
  expect(app.pathname()).toBe('/');
  expect(app.shows('Settings')).toBe(true);
  expect(app.shows('Trying to reconnect')).toBe(false);
  // Home's own section reads the Host: that is the one visit, and it goes no further than Home.
  expect(app.ssh.dialed).toHaveLength(1);
});
