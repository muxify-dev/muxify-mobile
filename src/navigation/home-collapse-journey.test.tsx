import { deviceSettingsStore } from '@/settings/device-settings';
import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A tap on a Host's header in the Sessions view collapses its section: the rows go, the Connection
 * is released, the choice is saved per Host, and the other Host is not
 * touched.
 */

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('collapses one section, releases its Connection, and saves the choice for that Host', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'], settings: { homeTab: 'sessions' } });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')], sessions: [{ id: '$0', name: 'alpha-session' }] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')], sessions: [{ id: '$1', name: 'beta-session' }] }), 'Second Host');
  await app.waitFor('Session alpha-session');
  await app.waitFor('Session beta-session');
  expect(app.ssh.disconnected).toEqual([]);

  await app.press('Collapse Dev Host');
  expect(app.shows('Session alpha-session')).toBe(false);
  expect(app.shows('Session beta-session')).toBe(true);
  expect(app.shows('Expand Dev Host')).toBe(true);
  expect(app.shows('Collapse Second Host')).toBe(true);

  const [dev, second] = app.hosts;
  expect((await deviceSettingsStore().load()).collapsedHosts).toEqual([dev!.id]);
  // The Connection is dropped once nothing holds it.
  await app.idle(100);
  expect(app.ssh.disconnected.map((host) => host.id)).toEqual([dev!.id]);

  await app.press('Expand Dev Host');
  await app.waitFor('Session alpha-session');
  expect((await deviceSettingsStore().load()).collapsedHosts).toBeUndefined();
  expect(second).toBeDefined();
});
