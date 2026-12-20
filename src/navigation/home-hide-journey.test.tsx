import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('hides a Host from the one list with its Connection, and shows it again from the Hosts page and from the menu', async () => {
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
  await app.press('Hosts');
  expect(await app.spokenValueOf('Second Host')).toBe('Hidden, second-host.local');
  await app.pressInRowMenu('Second Host', 'Show on Home');
  expect(await app.spokenValueOf('Second Host')).toBe('second-host.local');
  await app.back();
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
