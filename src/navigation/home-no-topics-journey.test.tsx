import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

import { act } from 'expo-router/testing-library';

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

it('keeps a Host with no Topics on its Sessions in the Board view', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Old Host' }], servers: ['Old Host'], silent: true });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await act(async () => app.hostServers['Old Host']!.become({ kind: 'sessions-only', reason: 'no muxify' }));

  await app.waitFor('Topic Alpha');
  await app.waitFor('Old Host');
  await app.waitFor('Topics are unavailable on Old Host: no muxify');
});
