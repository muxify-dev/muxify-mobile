import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Go Home on an explicit reconnect's reconnect: the Last Place names a Session the
 * Host does not have, so the Connection Screen stays up, and Go Home goes to
 * Home, which the cold start put under the Terminal Screen, at the Host's
 * section with its Sessions.
 */

it("goes Home from Go Home on an explicit reconnect's reconnect, at the Host's first Session", async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true, homeTab: 'sessions' },
    at: ([host]) => `/terminal?hostId=${host!.id}&session=e2e-reconnect-gone&reconnect=1`,
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect-gone' },
  });
  const [host] = app.hosts;
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'e2e-reconnect' }] }));

  await app.waitFor('e2e-reconnect-gone is no longer on Dev Host');
  await app.press('Go Home');
  expect(app.pathname()).toBe('/');
  await app.waitFor('Dev Host');
  await app.waitFor('Session e2e-reconnect');
  expect(app.scrolledTo()).toBe(`${host!.id}:e2e-reconnect`);
});
