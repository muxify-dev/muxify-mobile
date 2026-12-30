import { mountApp } from '@/test-support/whole-app';
import { act, screen } from 'expo-router/testing-library';

it('limits the wait for a Host-only Tab to the same two seconds', async () => {
  const page = 'http://localhost:3000/form';
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    lastPlace: { host: 'Dev Host', session: 'api', tab: { window: '@2', url: page, page, scrollY: 0 } },
    unreachable: ['Dev Host'],
  });
  const remaining = Number(screen.getSearchParams().launchUntil) - Date.now();
  expect(remaining).toBeGreaterThan(0);
  expect(remaining).toBeLessThanOrEqual(2000);
  await act(async () => { await jest.advanceTimersByTimeAsync(remaining - 1); });
  expect(app.pathname()).toBe('/web-view');
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
  expect(app.pathname()).toBe('/');
});
