import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** Home's ＋ on a phone with one Host: it does not ask for the Host. */
it('opens New Topic for the one Host at once', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  await app.pushSnapshot(snapshotPush({ topics: [{ id: 'a', label: 'Alpha', benched: false }], sessions: [{ id: '$0', name: 'dev-session' }] }));
  await app.waitFor('Topic Alpha');
  await app.pressIn('New', 'New Topic');
  expect(app.pathname()).toBe('/new-topic');
});
