import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A pull to refresh is the user's own ask for fresh data, so it applies the
 * order changes that wait behind "Show N changes from {Host}" (ADR 0083,
 * ADR 0085), in the Sessions view too.
 */

const SHOW_ONE = 'Show 1 change from Dev Host';

it('does the same in the Sessions view: a Session that the Host dropped goes at the pull, and the pill goes', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'sessions' } });
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'alpha' }, { id: '$2', name: 'beta' }] }));
  await app.waitFor('alpha');
  await app.listAppears();
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$2', name: 'beta' }] }), undefined, /alpha|beta/);
  await app.idle(10_000);
  expect(app.shows('alpha')).toBe(true);
  await app.waitFor(SHOW_ONE);

  await app.pull();
  expect(app.shows('alpha')).toBe(false);
  expect(app.shows(SHOW_ONE)).toBe(false);
});
