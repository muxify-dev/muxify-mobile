import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that cannot be reached keeps its last rows on Home, dimmed, and says so in the line below Hosts (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('opens a dimmed row at once, as a live Host does, and does not wait for the Host to answer', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Down Host' }], unreachable: ['Down Host'], listings: SAVED });
  await app.idle(60000);
  await app.waitFor('No answer · Try now');

  // The Host is still down, and the tap does not try it again first: the row opens.
  await app.press('Topic Cached');
  await app.idle(100);
  expect(app.pathname()).toBe('/topic-add-session');
});
