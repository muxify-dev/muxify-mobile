import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';
import { fireEvent, screen } from 'expo-router/testing-library';

/** A Host that cannot be reached keeps its last rows on Home, dimmed, with their icons and in the line below Hosts, and no row of the list says it (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });

const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('keeps its saved rows, with its problem and Try again in the title, while the other Host is live', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Down Host' }],
    unreachable: ['Down Host'],
    servers: ['Down Host'],
    listings: SAVED,
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));

  await app.waitFor('Topic Alpha');
  await app.waitFor('Topic Cached');
  await app.idle(60000);
  await app.waitFor('No answer · Try now');
  // The cards of Down Host say the state in their menu: no line moves the list, no Banner covers Home, and Dev Host has none.
  expect(app.shows('Try Down Host again')).toBe(true);
  expect(app.shows('Try Dev Host again')).toBe(false);
  expect(app.shows('notice-blocker')).toBe(false);
  expect(await app.symbolsIn('Topic Cached')).not.toContain('exclamationmark.triangle.fill');
  expect(await app.symbolsIn('Topic Alpha')).not.toContain('exclamationmark.triangle.fill');
  expect(app.shows('Could not reach Down Host')).toBe(false);

  app.ssh.down.delete('Down Host');
  await fireEvent.press(screen.getByTestId('hosts-title'));
  await app.idle(1000);
  await app.pushSnapshot(snapshotPush({ topics: [topic('c', 'Cached'), topic('d', 'Fresh')] }), 'Down Host');
  await app.waitFor('Topic Fresh');
  expect(app.shows('No answer · Try now')).toBe(false);
  expect(app.shows('Try Down Host again')).toBe(false);
});
