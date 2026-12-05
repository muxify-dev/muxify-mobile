import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Home and the Host Screen, as `e2e/home.ad` walked them on the simulator:
 * Home lists the Host and no Session, the Host's row opens its Host Screen
 * with the Host's Sessions, and Back comes to Home with its Settings.
 */

it('opens the Host Screen from the Host row, and Back comes to Home', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const [host] = app.hosts;
  app.hostServer.streams.snapshot = [snapshotPush({ sessions: [{ id: '$0', name: '0' }] })];

  await app.waitFor('Host Dev Host');
  expect(app.pathname()).toBe('/');
  expect(app.shows('Session 0')).toBe(false);

  await app.press('Host Dev Host');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');
  await app.waitFor('Session 0');
  expect(app.shows('Settings')).toBe(false);

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Settings');
  await app.waitFor('Host Dev Host');
  expect(app.shows('Session 0')).toBe(false);
});
