import { mountApp } from '@/test-support/whole-app';
import { GRACE_MS } from '@/tmux/link-watch';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that cannot be reached keeps its last rows on Home, dimmed, and says so in the bar's status button (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('opens a dimmed row at once, as a live Host does, and does not wait for the Host to answer', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Down Host' }], unreachable: ['Down Host'], listings: SAVED });
  // The Host says it cannot be reached only after the Grace Time (D6).
  await app.idle(GRACE_MS);
  await app.waitFor('Host status');

  // The Host is still down, and the tap does not try it again first: the row opens.
  await app.press('Topic Cached');
  await app.idle(100);
  expect(app.pathname()).toBe('/topic-add-session');
});
