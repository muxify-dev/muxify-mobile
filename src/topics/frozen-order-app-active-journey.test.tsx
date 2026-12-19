import { AppState } from 'react-native';

import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

import { act } from 'expo-router/testing-library';

/**
 * The Sessions view keeps its order while it is on screen, and settles by
 * activity anew when the user pulls, comes back to Home, or the app comes back
 * from the background (ADR 0085).
 */

const SESSIONS = ['Session alpha', 'Session beta', 'Session gamma'];
const quiet = snapshotPush({ sessions: [{ id: '$1', name: 'alpha', activity: 300 }, { id: '$2', name: 'beta', activity: 200 }, { id: '$3', name: 'gamma', activity: 100 }] });
const gammaBusy = snapshotPush({ sessions: [{ id: '$1', name: 'alpha', activity: 300 }, { id: '$2', name: 'beta', activity: 200 }, { id: '$3', name: 'gamma', activity: 999 }] });

const appStates: ((state: string) => void)[] = [];

beforeEach(() => {
  appStates.length = 0;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
    if (type === 'change') appStates.push(handler as (state: string) => void);
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => jest.restoreAllMocks());

const started = async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }], settings: { homeTab: 'sessions' } });
  await app.pushSnapshot(quiet);
  await app.waitFor('Session gamma');
  expect(app.order(SESSIONS)).toEqual(['Session alpha', 'Session beta', 'Session gamma']);
  await app.pushSnapshot(gammaBusy);
  // The Session that became the most active keeps its place while the list is on screen.
  expect(app.order(SESSIONS)).toEqual(['Session alpha', 'Session beta', 'Session gamma']);
  return app;
};

it('puts the most active Session first when the app comes back from the background', async () => {
  const app = await started();

  await act(async () => { for (const change of appStates) change('active'); });
  await app.idle(0);
  expect(app.order(SESSIONS)).toEqual(['Session gamma', 'Session alpha', 'Session beta']);
});
