import { mountApp } from '@/test-support/whole-app';

/**
 * A cold start whose Last Place names a Session the Host does not have, as
 * `e2e/reconnect-failed.ad` and `e2e/reconnect-choose-session.ad` walk it on
 * the simulator: the reconnect stops at "Looking for the Session" and stays
 * there, with Choose a Session and Go to Host and no Try again, as a retry
 * would fail the same way. Choose a Session reads the Host's Sessions again,
 * so it lists one that the Host made since.
 */

const LIST_SESSIONS = /^tmux -u 'list-sessions'/;

it('stops a cold start at a missing Session, and Choose a Session lists the Host\'s Sessions read again', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect-later' },
  });

  await app.waitFor('e2e-reconnect-later is no longer on Dev Host');
  expect(app.pathname()).toBe('/terminal');
  await app.waitFor('Looking for the Session, failed');
  await app.waitFor('Choose a Session');
  await app.waitFor('Go to Host');
  expect(app.shows('Try again')).toBe(false);

  // absence: no retry by itself, and the screen stays.
  await app.idle(5000);
  expect(app.shows('e2e-reconnect-later is no longer on Dev Host')).toBe(true);
  expect(app.ssh.commands.filter((command) => LIST_SESSIONS.test(command))).toHaveLength(1);

  app.ssh.exec = (command) => ({
    stdout: LIST_SESSIONS.test(command) ? '<sessions>0\t1\n<sessions>e2e-reconnect-later\t1\n' : '',
    stderr: '',
    exitCode: 0,
  });
  expect(app.shows('Close Choose')).toBe(false);
  await app.press('Choose a Session');
  await app.waitFor('Close Choose');
  await app.waitFor('e2e-reconnect-later');
  expect(app.ssh.commands.filter((command) => LIST_SESSIONS.test(command))).toHaveLength(2);
});
