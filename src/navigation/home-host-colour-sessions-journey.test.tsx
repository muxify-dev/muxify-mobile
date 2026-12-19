import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

it('names the Host on the Session rows of No Topic and of the Sessions view, in their labels and the first section of their menus, while two Hosts are on', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'alpha' }] }));
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$2', name: 'beta' }] }), 'Second Host');

  await app.press('No Topic');
  await app.waitFor('Session alpha, on Dev Host');
  await app.waitFor('Session beta, on Second Host');
  expect(await app.menuTitles('Session alpha, on Dev Host')).toEqual(['Dev Host']);
  expect(await app.menuTitles('Session beta, on Second Host')).toEqual(['Second Host']);

  await app.select('Home view', 'sessions');
  await app.waitFor('Session alpha, on Dev Host');
  expect(await app.menuTitles('Session beta, on Second Host')).toEqual(['Second Host']);

  await app.select('Home view', 'board');
  await app.pressIn('Second Host', 'Hide');
  await app.idle(1500);
  await app.select('Home view', 'sessions');
  expect(app.shows('Session alpha, on Dev Host')).toBe(false);
  expect(app.shows('Session alpha')).toBe(true);
  expect(await app.menuTitles('Session alpha')).toEqual([]);
});
