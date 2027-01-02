import { mountApp } from '@/test-support/whole-app';

import { router } from 'expo-router';
import { act } from 'expo-router/testing-library';

/**
 * `/return-to`, which stands in the stack for a place that the user left by a
 * link (ADR 0118). Under another screen it does nothing. When Back shows it, it
 * finds the Session and the place's own screen takes its place.
 */

const params = (hostId: string, session: string, page?: string) => new URLSearchParams({
  hostId, session, topicId: '', name: session, ...(page ? { url: page, page, window: '@1', scrollY: '0' } : {}),
}).toString();

it('waits under another screen, then opens the Session or the page again, and says why when it cannot', async () => {
  let hostId = '';
  const app = await mountApp({
    hosts: [{ displayName: 'Home Mac' }],
    settings: { homeTab: 'sessions' },
    at: ([host]) => { hostId = host!.id; return '/'; },
  });
  await app.waitFor('Home Mac');
  app.ssh.exec = () => ({ stdout: '<sessions>api\t1\n', stderr: '', exitCode: 0 });
  const push = async (...urls: string[]) => {
    await act(async () => { for (const url of urls) router.push(url as never); });
    await app.idle(0);
  };

  await push(`/return-to?${params(hostId, 'api')}`, '/settings');
  const asked = app.ssh.commands.length;
  await app.idle(3000);
  expect(app.pathname()).toBe('/settings');
  expect(app.ssh.commands.length).toBe(asked);
  await app.back();
  await app.idle(0);
  expect(app.pathname()).toBe('/terminal');
  await app.back();
  expect(app.pathname()).toBe('/');

  await push(`/return-to?${params(hostId, 'api', 'https://example.org/guide')}`);
  expect(app.pathname()).toBe('/web-view');
  await app.back();
  expect(app.pathname()).toBe('/');

  await push(`/return-to?${params(hostId, 'gone')}`);
  await app.waitFor('gone is no longer on Home Mac');
  expect(app.pathname()).toBe('/return-to');
  await app.press('Go Home');
  expect(app.pathname()).toBe('/');

  await push(`/return-to?${params('deleted', 'api')}`);
  await app.waitFor('This Host is no longer saved.');
});
