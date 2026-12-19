import { mountApp } from '@/test-support/whole-app';

/** Every saved Host is off: Home says so, in place of the no-Hosts first-run state, and dials nothing. */

it('tells that all Hosts are off, and not that there are none', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host', disabled: true }] });

  await app.waitFor('All Hosts are off');
  expect(app.shows('Turn one on in Settings.')).toBe(true);
  expect(app.shows('No Hosts')).toBe(false);
  expect(app.shows('Add Host')).toBe(false);
  await app.idle(3000);
  expect(app.ssh.dialed).toHaveLength(0);

  await app.press('Open Settings');
  expect(app.pathname()).toBe('/settings');
  await app.press('Hosts');
  expect(await app.spokenValueOf('Dev Host')).toBe('Off, dev-host.local');
});
