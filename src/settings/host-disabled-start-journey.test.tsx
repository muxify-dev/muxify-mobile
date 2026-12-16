import { mountApp } from '@/test-support/whole-app';

/**
 * A cold start with a Host turned off on an earlier run: the app shows it
 * nowhere but Settings, dials only the other Host, and does not reconnect to a
 * Last Place on it.
 */

it('starts with a Host off: no section, no dial, no reconnect to its Last Place', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host', disabled: true }, { displayName: 'Second Host' }],
    servers: ['Second Host'],
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect' },
  });

  await app.waitFor('Collapse Second Host');
  await app.idle(3000);
  expect(app.pathname()).toBe('/');
  expect(app.shows('Collapse Dev Host')).toBe(false);
  expect(app.shows('Trying to reconnect')).toBe(false);
  expect(app.ssh.dialed.map((host) => host.displayName)).toEqual(['Second Host']);

  // The Host Screen of the Host that is off finds no Host and does not dial it.
  await app.openHostScreen('Dev Host');
  await app.waitFor('This Host is no longer saved.');
  expect(app.ssh.dialed.map((host) => host.displayName)).toEqual(['Second Host']);
});
