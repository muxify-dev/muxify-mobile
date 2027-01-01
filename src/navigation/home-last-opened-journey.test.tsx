import { act } from '@testing-library/react-native';

import { deviceHostStore } from '@/storage/device-store';
import { placeOwner } from '@/storage/records';
import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

/**
 * Mark Last Opened: Home marks the card of the Last Opened only while the
 * switch is on, and the mark follows each arrival. The harness has no Control
 * Connection, so the test writes the record that the Attach writes.
 */
it('marks the card opened last once Mark Last Opened is on, and the closed row over it', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const arrive = (session: string, topicId: string | null) => act(() =>
    deviceHostStore().rememberLastOpened({ hostId: app.hosts[0]!.id, owner: placeOwner(topicId, session), session }));
  await app.pushSnapshot(snapshotPush({
    topics: [{ id: 'a', label: 'Alpha', benched: false }, { id: 'b', label: 'Beta' }],
    sessions: [{ id: '$1', name: 'work', topic: 'a' }, { id: '$2', name: 'scratch' }],
  }));
  await arrive('work', 'a');
  await app.waitFor('Topic Alpha');
  expect(app.shows('Topic Alpha, Last opened')).toBe(false);

  await app.press('Settings');
  await app.toggle('Mark Last Opened', true);
  await app.back();
  await app.waitFor('Topic Alpha, Last opened');

  await arrive('later', 'b');
  await app.waitFor('Bench, Last opened');
  expect(app.shows('Topic Alpha')).toBe(true);
  await app.press('Bench, Last opened');
  await app.waitFor('Topic Beta, Last opened');
  expect(app.shows('Bench')).toBe(true);

  await arrive('scratch', null);
  await app.waitFor('No Topic, Last opened');
  await app.press('No Topic, Last opened');
  await app.waitFor('Session scratch, Last opened');
});
