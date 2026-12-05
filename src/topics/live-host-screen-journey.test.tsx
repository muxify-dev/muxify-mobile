import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A Topic that the Mac makes while the Host Screen is open, as
 * `e2e/live-host-screen.sh` showed it on the simulator: the Host Server's next
 * snapshot push puts its card on the open screen, with no visit to another
 * screen. `e2e/host-server.test.ts` shows that a real `muxify server` sends
 * that push when `muxify topic new` makes a Topic.
 */

const ALREADY_THERE = { id: 'there', label: 'e2e Already There', benched: false };
const MADE_ON_THE_HOST = { id: 'made', label: 'e2e Made on the Host', benched: false };

it('shows a Topic that the Host Server pushes while the Host Screen is open', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const [host] = app.hosts;
  app.hostServer.streams.snapshot = [snapshotPush({ topics: [ALREADY_THERE] })];

  await app.press('Host Dev Host');
  await app.waitFor('Topic e2e Already There');
  expect(app.shows('Topic e2e Made on the Host')).toBe(false);

  await app.pushSnapshot(snapshotPush({ topics: [ALREADY_THERE, MADE_ON_THE_HOST] }));
  await app.waitFor('Topic e2e Made on the Host');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Topic e2e Already There');
  await app.waitFor('Host Options');
});
