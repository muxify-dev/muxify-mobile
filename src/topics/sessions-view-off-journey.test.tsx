import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

/**
 * Home's Sessions view is the phone's own view of every Host's Sessions: a Host
 * whose Mac shows only the Board (`sidebar.sessions` off) lists its Sessions
 * there too, as the Board lists them under No Topic.
 */

it('lists the Sessions of a Host whose Mac shows only the Board', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'sessions' } });
  await app.pushSnapshot({
    ...snapshotPush({ sessions: [{ id: '$1', name: 'alpha', activity: 100 }, { id: '$2', name: 'beta', activity: 200 }] }),
    sidebar: { sessions: false, topics: true },
  });

  await app.waitFor('Session beta');
  expect(app.order(['Session alpha', 'Session beta'])).toEqual(['Session beta', 'Session alpha']);
});
