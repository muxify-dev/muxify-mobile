import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Back from an explicit reconnect's Terminal Screen: the cold start puts Home under
 * the Terminal Screen, as if the user had tapped there, so Back comes to
 * Home. The Session here is gone, as the harness has no Attach.
 */

it('goes Back from an explicit reconnect\'s Terminal Screen to Home', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true, homeTab: 'sessions' },
    at: ([host]) => `/terminal?hostId=${host!.id}&session=e2e-reconnect-gone&reconnect=1`,
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect-gone' },
  });
  // Home is under the Terminal Screen, and its section of the Host holds a subscription.
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'e2e-reconnect' }] }));

  // The Connection Screen names the failure in its title.
  await app.waitFor('e2e-reconnect-gone is no longer on Dev Host');
  expect(app.pathname()).toBe('/terminal');

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Dev Host');
});
