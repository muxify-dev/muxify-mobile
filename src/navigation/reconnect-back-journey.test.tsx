import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Back from a cold start's Terminal Screen, as the end of
 * `e2e/reconnect-on-start.ad` walks it on the simulator: the cold start puts
 * the Host Screen and then Home under the Terminal Screen, as if the user had
 * tapped there, so Back comes to the Host Screen and then to Home. The
 * Session here is gone, as the harness has no Attach.
 */

it('goes Back from a cold start\'s Terminal Screen to the Host Screen, then Home', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect-gone' },
  });
  const [host] = app.hosts;
  // The cold start opened the Host Screen under the Terminal Screen, so its subscription is open already.
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'e2e-reconnect' }] }));

  await app.waitFor('Trying to reconnect');
  expect(app.pathname()).toBe('/terminal');

  await app.back();
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');
  await app.waitFor('Session e2e-reconnect');

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Host Dev Host');
});
