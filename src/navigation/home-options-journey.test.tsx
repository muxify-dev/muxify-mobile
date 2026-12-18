import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** The ⋯ menu of a Host's header in the Sessions view carries the Host Options of the old Host Screen. */

it("offers the Host's Options in its header, with New Session opening the form", async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'sessions' } });
  const [host] = app.hosts;
  await app.pushSnapshot(snapshotPush({ topics: [{ id: 'a', label: 'Alpha', benched: false }] }));

  await app.waitFor('Options for Dev Host');
  expect(app.shows('New Topic')).toBe(true);
  expect(app.shows('Mark All as Read')).toBe(true);
  await app.press('New Session');
  expect(app.pathname()).toBe('/session-form');
  await app.back();

  await app.pressIn('Options for Dev Host', 'New Topic');
  expect(app.pathname()).toBe('/new-topic');
  expect(host).toBeDefined();
});
