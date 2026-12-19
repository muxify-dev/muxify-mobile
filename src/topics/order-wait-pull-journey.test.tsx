import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A pull to refresh is the user's own ask for fresh data, so it applies the
 * order changes that wait behind "Show N changes from {Host}" (ADR 0083,
 * ADR 0085), for every Host that waits, as Show does.
 */

const SHIP = { id: 'ship', label: 'Ship', benched: false, sortKey: 'a' };
const DOCS = { id: 'docs', label: 'Docs', benched: false, sortKey: 'b' };
const SHOW_ONE = 'Show 1 change from Dev Host';

it('applies a reorder that waits behind Show when the user pulls to refresh, and the pill goes', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'board' } });
  await app.pushSnapshot(snapshotPush({ topics: [SHIP, DOCS] }));
  await app.waitFor('Topic Ship');
  expect(app.order(['Topic Ship', 'Topic Docs'])).toEqual(['Topic Ship', 'Topic Docs']);

  await app.listAppears();
  await app.pushSnapshot(snapshotPush({ topics: [{ ...DOCS, sortKey: '0' }, SHIP] }), undefined, /ship|docs/);
  await app.idle(10_000);
  expect(app.order(['Topic Ship', 'Topic Docs'])).toEqual(['Topic Ship', 'Topic Docs']);
  await app.waitFor(SHOW_ONE);

  await app.pull();
  expect(app.order(['Topic Ship', 'Topic Docs'])).toEqual(['Topic Docs', 'Topic Ship']);
  expect(app.shows(SHOW_ONE)).toBe(false);
});
