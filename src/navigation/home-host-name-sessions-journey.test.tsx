import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

it('draws the name on the Session rows of No Topic and of the Sessions view, and keeps the Host in their labels and menus', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$1', name: 'alpha' }] }));
  await app.pushSnapshot(snapshotPush({ sessions: [{ id: '$2', name: 'beta' }] }), 'Second Host');

  await app.press('No Topic');
  await app.waitFor('Session alpha, on Dev Host');
  await app.waitFor('Session beta, on Second Host');
  expect(await app.menuTitles('Session alpha, on Dev Host')).toEqual(['Dev Host']);
  expect(await app.menuTitles('Session beta, on Second Host')).toEqual(['Second Host']);
  expect(await app.textsIn('Session alpha, on Dev Host')).not.toContain('Dev Host');
  expect(await app.textsIn('Session beta, on Second Host')).toContain('Second Host');

  await app.select('Home view', 'sessions');
  await app.waitFor('Session alpha, on Dev Host');
  expect(await app.textsIn('Session alpha, on Dev Host')).not.toContain('Dev Host');
  expect(await app.textsIn('Session beta, on Second Host')).toContain('Second Host');
  expect(await app.menuTitles('Session beta, on Second Host')).toEqual(['Second Host']);

  await app.select('Home view', 'board');
  await app.pressIn('Second Host', 'Hide');
  await app.idle(1500);
  await app.select('Home view', 'sessions');
  expect(app.shows('Session alpha, on Dev Host')).toBe(false);
  expect(await app.textsIn('Session alpha')).not.toContain('Second Host');
  expect(await app.menuTitles('Session alpha')).toEqual([]);
});
