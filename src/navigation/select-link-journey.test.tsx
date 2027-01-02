import { mountApp } from '@/test-support/whole-app';
import { topicPush } from '@/test-support/fake-host-server';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

/**
 * `muxify://select`, the link that another program gives for a Session: it
 * names the machine and the Session, and opens the same Terminal Screen as
 * `muxify://terminal`. A link that leads nowhere says why and offers Home. The
 * harness has no Attach, so the Session itself is not reached.
 */

const LIST_SESSIONS = /^tmux -u 'list-sessions'/;

it('opens the Terminal Screen of the named Session, and says why when it cannot', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Home Mac', address: 'desktop.tail1234.ts.net' }, { displayName: 'Old Mac', disabled: true }],
    settings: { homeTab: 'sessions', reconnectOnStart: true },
    lastPlace: { host: 'Home Mac', session: 'other' },
    at: '/select?host=Desktop&session=work%2Fgone',
  });
  const listed = { stdout: '<sessions>work/my api 50%\t1\n', stderr: '', exitCode: 0 };
  app.ssh.exec = () => listed;
  const follow = async (url: string) => {
    await act(async () => router.push(url as never));
    await app.idle(0);
  };

  // A cold start on a Session that is gone: the message, and Home under it, which does not open the Last Place.
  await app.waitFor('work/gone is no longer on Home Mac');
  expect(app.pathname()).toBe('/select');
  expect(app.shows('Choose a Session')).toBe(false);
  await app.press('Go Home');
  expect(app.pathname()).toBe('/');
  await app.waitFor('Home Mac');

  await follow('/select?host=desktop&session=work%2Fmy%20api%2050%25');
  expect(app.pathname()).toBe('/terminal');
  await app.waitFor('work/my api 50%');
  expect(app.backTitle()).toBeNull();

  // A link that comes over another screen goes Back to that screen, and the button says so.
  await act(async () => router.push('/settings'));
  app.hostServer.pushes.topic = topicPush('bay', 'Bay', [{ id: '$2', name: 'bay-1' }]);
  await follow('/select?host=desktop&topic=bay');
  expect(app.pathname()).toBe('/terminal');
  await app.waitFor('bay-1');
  expect(app.backTitle()).toBe('Settings');
  await app.back();
  expect(app.pathname()).toBe('/settings');
  // The first link's Session was under Settings. It opens again, and only then Back goes to Home.
  await app.back();
  await app.idle(0);
  expect(app.pathname()).toBe('/terminal');
  await app.waitFor('work/my api 50%');
  expect(app.backTitle()).toBeNull();
  await app.back();
  expect(app.pathname()).toBe('/');

  app.hostServer.pushes.topic = topicPush('bay', 'Bay');
  await follow('/select?host=desktop&topic=bay');
  await app.waitFor('Bay has no live Session on Home Mac.');
  await app.press('Go Home');
  app.hostServer.pushes.topic = null;

  for (const [url, message] of [
    ['/select?host=laptop&session=0', 'No Host named laptop is saved and turned on.'],
    ['/select?host=old-mac&session=0', 'No Host named old-mac is saved and turned on.'],
    ['/select?host=desktop&topic=gone', 'This Topic no longer exists on the Host.'],
    ['/select?session=0', 'This link names no Host.'],
    ['/select?host=desktop', 'This link names no Session.'],
  ] as const) {
    await follow(url);
    await app.waitFor(message);
    await app.press('Go Home');
    expect(app.pathname()).toBe('/');
  }

  // tmux does not answer: the message, and a retry that opens the Session once it does.
  app.ssh.exec = () => ({ stdout: '', stderr: 'broken', exitCode: 2 });
  await follow('/select?host=desktop&session=work%2Fmy%20api%2050%25');
  await app.waitFor('Could not look for work/my api 50% on Home Mac');
  app.ssh.exec = () => listed;
  await app.press('Try again');
  expect(app.pathname()).toBe('/terminal');

  // The link only looked: every command it ran on the Host lists the Sessions.
  expect(app.ssh.commands.filter((command) => !LIST_SESSIONS.test(command))).toEqual([]);
});
