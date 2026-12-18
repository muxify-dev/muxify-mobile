import { mountApp } from '@/test-support/whole-app';

/**
 * A Host whose Host CLI has no Host Server: its section on Home shows
 * Sessions only, and its ⋯ offers New Session and no New Topic. New Session
 * opens the New Session sheet.
 */

it('offers New Session in the Host\'s ⋯ when the Host has no Host Server, and opens its sheet', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'sessions' } });
  app.hostServer.become({ kind: 'sessions-only', reason: 'the Host CLI could not be installed (no muxify)' });

  await app.waitFor('Options for Dev Host');
  await app.pressIn('Options for Dev Host', 'New Session');
  expect(app.pathname()).toBe('/session-form');
  await app.waitFor('Create');
});
