import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Hide in a Host's options of Home's ⋯ menu takes its cards out of the list and
 * its Connection with them; Settings and the ⋯ menu show it again (ADR 0082).
 */

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('hides a Host from the one list with its Connection, and shows it again from Settings and from the menu', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Second Host');
  await app.waitFor('Topic Beta');
  const dials = (name: string) => app.ssh.dialed.filter((host) => host.displayName === name).length;
  expect(dials('Second Host')).toBe(1);

  await app.pressIn('Second Host', 'Hide');
  await app.idle(1500);
  expect(app.shows('Topic Beta')).toBe(false);
  expect(app.shows('Topic Alpha')).toBe(true);
  expect(app.ssh.disconnected.map((host) => host.displayName)).toContain('Second Host');

  await app.press('Settings');
  await app.waitFor('Hidden on Home · second-host.local:22');
  await app.press('Show Second Host on Home');
  await app.back();
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Second Host');
  await app.waitFor('Topic Beta');
  expect(dials('Second Host')).toBe(2);

  await app.pressIn('Second Host', 'Hide');
  await app.idle(1500);
  expect(app.shows('Topic Beta')).toBe(false);
  await app.press('Show Second Host');
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Second Host');
  await app.waitFor('Topic Beta');
});
