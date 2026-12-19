import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

it("goes Home and scrolls to the first Session of the Host", async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }],
    servers: ['Second Host'],
    settings: { homeTab: 'sessions' },
    at: ([, second]) => `/terminal?hostId=${second!.id}&session=0`,
  });
  const second = app.hosts[1]!;
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'second-session' }] }), 'Second Host');

  await act(async () => router.dismissTo({ pathname: '/', params: { toHost: second.id } }));
  await app.idle(0);
  await app.waitFor('Session second-session');
  expect(app.scrolledTo()).toBe(`${second.id}:second-session`);
});
