import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

/**
 * Go Home from a Host's Terminal Screen, as Disconnect, Go Home and the Grip
 * action Home do it (`useGoHome`): Home comes up and scrolls to that Host's
 * first card in the Board's one list, or to its header in the Sessions view.
 */

const topic = (id: string, label: string) => ({ id, label, benched: false });

it("goes Home from a Terminal Screen and scrolls to that Host's first card", async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }],
    servers: ['Second Host'],
    at: ([, second]) => `/terminal?hostId=${second!.id}&session=0`,
  });
  const second = app.hosts[1]!;
  expect(app.pathname()).toBe('/terminal');
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Second Host');

  await act(async () => router.dismissTo({ pathname: '/', params: { toHost: second.id } }));
  await app.idle(0);
  expect(app.pathname()).toBe('/');
  await app.waitFor('Topic Beta');
  await app.idle(0);
  expect(app.scrolledTo()).toBe(`${second.id}:b`);
});
