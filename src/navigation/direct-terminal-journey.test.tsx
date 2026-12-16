import { mountApp } from '@/test-support/whole-app';

/**
 * Back from a Terminal Screen that a link opened, as `muxify://terminal`
 * opens it on a cold start: the Terminal Screen puts the Host Screen and
 * then Home under itself, so Back comes to the Host Screen and then Home.
 * The harness has no Attach, so the Session is not reached.
 */

it('goes Back from the Terminal Screen of a link to the Host Screen, then Home', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    at: ([host]) => `/terminal?hostId=${host!.id}&session=0`,
  });
  const [host] = app.hosts;
  expect(app.pathname()).toBe('/terminal');

  await app.back();
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Collapse Dev Host');
});
