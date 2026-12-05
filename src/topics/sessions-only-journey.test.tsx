import { mountApp } from '@/test-support/whole-app';

/**
 * A Host whose Host CLI has no Host Server, as `e2e/plus-without-topics.ad`
 * walks it on the simulator: the Host Screen shows Sessions only, with no ＋
 * menu and no New Topic, and Options offers New Session, which opens the New
 * Session sheet.
 */

it('offers New Session in Options when the Host has no Host Server, and opens its sheet', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const [host] = app.hosts;
  app.hostServer.become({ kind: 'sessions-only', reason: 'the Host CLI could not be installed (no muxify)' });

  await app.press('Host Dev Host');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');
  expect(app.shows('New')).toBe(false);
  expect(app.shows('New Topic')).toBe(false);

  await app.press('New Session');
  expect(app.pathname()).toBe('/session-form');
  await app.waitFor('Create');
});
