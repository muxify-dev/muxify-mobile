import { mountApp } from '@/test-support/whole-app';

/**
 * An explicit reconnect whose Last Place names a Session the Host does not have: the
 * reconnect stops at "Looking for the Session" and stays there, with Choose
 * a Session and Go Home and no Try again, as a retry would fail the same
 * way. Choose a Session reads the Host's Sessions again, so it lists one
 * that the Host made since.
 */

const LIST_SESSIONS = /^tmux -u 'list-sessions'/;

it('stops an explicit reconnect at a missing Session, and Choose a Session lists the Host\'s Sessions read again', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    at: ([host]) => `/terminal?hostId=${host!.id}&session=e2e-reconnect-later&reconnect=1`,
    lastPlace: { host: 'Dev Host', session: 'e2e-reconnect-later' },
  });

  await app.waitFor('e2e-reconnect-later is no longer on Dev Host');
  expect(app.pathname()).toBe('/terminal');
  expect(app.shows('Looking for the Session, failed')).toBe(false);
  await app.waitFor('Choose a Session');
  await app.waitFor('Go Home');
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
