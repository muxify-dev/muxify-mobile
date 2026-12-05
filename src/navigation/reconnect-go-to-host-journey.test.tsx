import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Go to Host on a cold start's reconnect, as `e2e/reconnect-go-home.ad`
 * starts it on the simulator: the Last Place names a Session the Host does
 * not have, so the Connection Screen stays up, and Go to Host opens the Host
 * Screen with the Host's Sessions. The cold start put the Host Screen and
 * Home under the Terminal Screen, so Back from there comes to Home.
 */

it('opens the Host Screen from Go to Host on a cold start\'s reconnect, and Back comes to Home', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect-gone' },
  });
  const [host] = app.hosts;
  // The cold start opened the Host Screen under the Terminal Screen, so its subscription is open already.
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'e2e-reconnect' }] }));

  await app.waitFor('e2e-reconnect-gone is no longer on Dev Host');
  await app.press('Go to Host');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');
  await app.waitFor('Session e2e-reconnect');

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Host Dev Host');
  await app.waitFor('Settings');
});
