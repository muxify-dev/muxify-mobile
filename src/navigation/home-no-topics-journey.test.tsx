import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host with no Host Server has no Topics, so Home shows its Sessions in the Board view too. */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

it('keeps a Host with no Topics on its Sessions in the Board view', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Old Host' }], servers: ['Old Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  app.hostServers['Old Host']!.become({ kind: 'sessions-only', reason: 'no muxify' });

  await app.waitFor('Topic Alpha');
  // Its Sessions come under its name, with the note that says why there are no Topics.
  await app.waitFor('Old Host');
  await app.waitFor('Topics are unavailable on Old Host: no muxify');
});
