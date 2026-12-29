import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

import { act } from 'expo-router/testing-library';

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

it('keeps the last Board when the Host Server stops', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Old Host' }], servers: ['Old Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Old Host');
  await app.waitFor('Topic Beta');
  await act(async () => app.hostServers['Old Host']!.become({ kind: 'sessions-only', reason: 'no muxify' }));

  await app.waitFor('Topic Alpha');
  await app.waitFor('Old Host');
  await app.waitFor('Host Server unavailable · Try now');
  expect(app.shows('Topic Beta')).toBe(true);
  expect(app.shows('Topics are unavailable on Old Host: no muxify')).toBe(false);
});
