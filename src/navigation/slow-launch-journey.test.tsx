import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

it('shows Home within two seconds and stays there when the Host answers late', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true, homeTab: 'sessions' },
    lastPlace: { host: 'Dev Host', session: 'api' },
  });
  await app.idle(2000);
  expect(app.pathname()).toBe('/');
  expect(app.shows('Trying to reconnect')).toBe(false);
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'api' }] }));
  await app.waitFor('Session api');
  await app.idle(4000);
  expect(app.pathname()).toBe('/');
});
