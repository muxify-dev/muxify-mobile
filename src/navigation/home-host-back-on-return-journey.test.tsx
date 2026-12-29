import { AppState } from 'react-native';
import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

import { act } from 'expo-router/testing-library';

/** A Host that did not answer is held again when the app comes back to the foreground, so a Host that is back clears its Host Problem with no tap (ADR 0090). */

const topic = (id: string, label: string) => ({ id, label, benched: false });

const appStates: ((state: string) => void)[] = [];

beforeEach(() => {
  appStates.length = 0;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
    if (type === 'change') appStates.push(handler as (state: string) => void);
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => jest.restoreAllMocks());

it('clears the Host Problem with no tap when the app comes back and the Host answers', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Down Host' }],
    unreachable: ['Down Host'],
    servers: ['Down Host'],
    listings: [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached')] }) }],
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.waitFor('Topic Alpha');
  await app.waitFor('Topic Cached');
  await app.idle(60000);
  await app.waitFor('No answer · Try now');
  const rows = app.order(['Topic Alpha', 'Topic Cached']);

  // The Host answers with the Topics it had, so a row that moved would be the try's.
  app.hostServers['Down Host']!.streams.snapshot = [snapshotPush({ topics: [topic('c', 'Cached')] })];
  app.ssh.down.delete('Down Host');
  await act(async () => { for (const change of appStates) change('background'); });
  await act(async () => { for (const change of appStates) change('active'); });
  await app.idle(0);

  expect(app.shows('No answer · Try now')).toBe(false);
  expect(await app.symbolsIn('Topic Cached')).not.toContain('exclamationmark.triangle.fill');
  expect(app.order(['Topic Alpha', 'Topic Cached'])).toEqual(rows);
});
