import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** The Host's submenu in Home's ⋯ menu, in the Sessions view too, carries the Host Options of the old Host Screen. */

it("offers the Host's Options in its header, with New Session opening the form", async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'sessions' } });
  const [host] = app.hosts;
  await app.pushSnapshot(snapshotPush({ topics: [{ id: 'a', label: 'Alpha', benched: false }], sessions: [{ id: '$0', name: 'dev' }] }));

  await app.waitFor('Dev Host');
  await app.waitFor('Session dev');
  await app.pressIn('Dev Host', 'Mark All as Read');
  await app.pressIn('Dev Host', 'New Session');
  expect(app.pathname()).toBe('/session-form');
  await app.back();

  await app.pressIn('Dev Host', 'New Topic');
  expect(app.pathname()).toBe('/new-topic');
  expect(host).toBeDefined();
});
