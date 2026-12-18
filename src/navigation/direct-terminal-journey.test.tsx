import { mountApp } from '@/test-support/whole-app';

/**
 * Back from a Terminal Screen that a link opened, as `muxify://terminal`
 * opens it on a cold start: the Terminal Screen puts Home under itself, so
 * Back comes to Home, which shows every Host. The harness has no
 * Attach, so the Session is not reached.
 */

it('goes Back from the Terminal Screen of a link to Home', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { homeTab: 'sessions' },
    at: ([host]) => `/terminal?hostId=${host!.id}&session=0`,
  });
  expect(app.pathname()).toBe('/terminal');

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Collapse Dev Host');
});
