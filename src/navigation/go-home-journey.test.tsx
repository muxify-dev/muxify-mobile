import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

/**
 * Go Home from a Host's Terminal Screen, as Disconnect, Go Home and the Grip
 * action Home do it (`useGoHome`): Home comes up and scrolls to that Host's
 * header, under the other Host's section.
 */

it("goes Home from a Terminal Screen and scrolls to that Host's header", async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }],
    servers: ['Second Host'],
    at: ([, second]) => `/terminal?hostId=${second!.id}&session=0`,
  });
  const second = app.hosts[1]!;
  expect(app.pathname()).toBe('/terminal');

  await act(async () => router.dismissTo({ pathname: '/', params: { toHost: second.id } }));
  await app.idle(0);
  expect(app.pathname()).toBe('/');
  await app.waitFor('Collapse Second Host');
  expect(app.scrolledTo()).toBe(`${second.id}:header`);
});
