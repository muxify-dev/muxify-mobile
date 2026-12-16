import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

/**
 * The Host Screen is not under the Terminal Screen: Home is. The Grip action
 * Host Screen, Disconnect and Go to Host still open it, over Home, so Back
 * from it goes to Home.
 */

it('opens the Host Screen over Home from a Terminal Screen, and Back from it goes to Home', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    at: ([host]) => `/terminal?hostId=${host!.id}&session=0`,
  });
  const [host] = app.hosts;
  expect(app.pathname()).toBe('/terminal');

  await act(async () => router.dismissTo({ pathname: '/hosts/[id]', params: { id: host!.id } }));
  await app.idle(0);
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Collapse Dev Host');
});
