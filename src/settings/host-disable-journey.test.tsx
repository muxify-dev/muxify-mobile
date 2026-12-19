import { mountApp } from '@/test-support/whole-app';

/**
 * Turning a Host off in Settings › Hosts, as `e2e/hosts.sh` does on the
 * simulator: Turn Off in the row's menu takes it off Home and closes its
 * Connection, the row stays on the Hosts page reading Off, and the switch in
 * the Host form turns it on again on Save, which brings it back and dials it.
 */

it('hides a Host that is turned off, closes its Connection, and brings it back when turned on', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'], settings: { homeTab: 'sessions' } });
  await app.waitFor('Dev Host');
  await app.waitFor('Second Host');
  expect(app.ssh.dialed.map((host) => host.displayName).sort()).toEqual(['Dev Host', 'Second Host']);

  await app.press('Settings');
  await app.press('Hosts');
  expect(await app.spokenValueOf('Dev Host')).toBe('dev-host.local');
  await app.pressInRowMenu('Dev Host', 'Turn Off');
  // The row stays, and the Host's Connection is closed at once.
  expect(await app.spokenValueOf('Dev Host')).toBe('Off, dev-host.local');
  expect(app.ssh.disconnected.map((host) => host.displayName)).toContain('Dev Host');

  await app.back();
  await app.back();
  await app.waitFor('Second Host');
  expect(app.shows('Dev Host')).toBe(false);
  await app.idle(3000);
  const devDials = () => app.ssh.dialed.filter((host) => host.displayName === 'Dev Host').length;
  expect(devDials()).toBe(1);

  await app.press('Settings');
  await app.press('Hosts');
  await app.press('Dev Host');
  expect(app.pathname()).toBe('/host-form');
  await app.toggle('Dev Host on', true);
  // A switch in the form waits for Save, as the rest of the form does.
  expect(devDials()).toBe(1);
  await app.press('Save');
  expect(app.pathname()).toBe('/hosts');
  expect(await app.spokenValueOf('Dev Host')).toBe('dev-host.local');
  await app.back();
  await app.back();
  await app.waitFor('Dev Host');
  expect(devDials()).toBe(2);
});
