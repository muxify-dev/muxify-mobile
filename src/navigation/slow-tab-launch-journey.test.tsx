import { mountApp } from '@/test-support/whole-app';
it('limits the wait for a Host-only Tab to the same two seconds', async () => {
  const page = 'http://localhost:3000/form';
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    lastPlace: { host: 'Dev Host', session: 'api', tab: { window: '@2', url: page, page, scrollY: 0 } },
    unreachable: ['Dev Host'],
  });
  await app.idle(1000);
  expect(app.pathname()).toBe('/web-view');
  await app.idle(1000);
  expect(app.pathname()).toBe('/');
});
