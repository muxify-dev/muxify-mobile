import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that cannot be reached keeps its last rows on Home, dimmed, and says so in its own header (D3). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('tries the Host again from a tap on a dimmed row, and opens the row when the Host answers', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Down Host' }], unreachable: ['Down Host'], listings: SAVED });
  await app.waitFor('Could not reach Down Host');

  // Still down: the try ends in the same problem, and the row does not open.
  await app.press('Topic Cached');
  await app.idle(500);
  expect(app.pathname()).toBe('/');
  // The header shows the try for 0.6 s at least, and then says when it failed.
  await app.idle(500);
  await app.waitFor('Could not reach Down Host · just now');
  expect(app.ssh.dialed.length).toBeGreaterThan(1);

  app.ssh.down.delete('Down Host');
  await app.press('Topic Cached');
  await app.idle(500);
  expect(app.pathname()).toBe('/topic-add-session');
});
