import { mountApp } from '@/test-support/whole-app';

/**
 * Turning a Host off in Settings → Hosts, as `e2e/hosts.sh` does on the
 * simulator: its Home section goes and its Connection closes, the row stays in
 * Settings reading Off, and turning it on again brings the section back and
 * dials it.
 */

it('hides a Host that is turned off, closes its Connection, and brings it back when turned on', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'], settings: { homeTab: 'sessions' } });
  await app.waitFor('Collapse Dev Host');
  await app.waitFor('Collapse Second Host');
  expect(app.ssh.dialed.map((host) => host.displayName).sort()).toEqual(['Dev Host', 'Second Host']);

  await app.press('Settings');
  await app.waitFor('Dev Host on');
  expect(app.shows('Off · dev-host.local:22')).toBe(false);
  await app.toggle('Dev Host on', false);
  await app.waitFor('Off · dev-host.local:22');
  // The row stays, and the Host's Connection is closed at once.
  expect(app.shows('Dev Host')).toBe(true);
  expect(app.ssh.disconnected.map((host) => host.displayName)).toContain('Dev Host');

  await app.back();
  await app.waitFor('Collapse Second Host');
  expect(app.shows('Collapse Dev Host')).toBe(false);
  await app.idle(3000);
  const devDials = () => app.ssh.dialed.filter((host) => host.displayName === 'Dev Host').length;
  expect(devDials()).toBe(1);

  await app.press('Settings');
  await app.toggle('Dev Host on', true);
  await app.back();
  await app.waitFor('Collapse Dev Host');
  expect(devDials()).toBe(2);
});
