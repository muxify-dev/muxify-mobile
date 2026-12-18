import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

/** Go Home in the Sessions view: Home scrolls to the Host's header, since the Sessions view keeps a section for each Host. */

it("goes Home and scrolls to the Host header", async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }],
    servers: ['Second Host'],
    settings: { homeTab: 'sessions' },
    at: ([, second]) => `/terminal?hostId=${second!.id}&session=0`,
  });
  const second = app.hosts[1]!;

  await act(async () => router.dismissTo({ pathname: '/', params: { toHost: second.id } }));
  await app.idle(0);
  await app.waitFor('Collapse Second Host');
  expect(app.scrolledTo()).toBe(`${second.id}:header`);
});
