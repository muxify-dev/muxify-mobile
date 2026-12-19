import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('marks each card with the colour of its Host while two Hosts are on Home, and draws no mark with one', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Second Host');
  await app.waitFor('Topic Alpha, on Dev Host');
  await app.waitFor('Topic Beta, on Second Host');
  expect(app.hostMarks().filter((colour) => colour === '#007aff' || colour === '#0a84ff')).not.toHaveLength(0);
  expect(new Set(app.hostMarks()).size).toBeGreaterThan(1);

  await app.pressIn('Second Host', 'Hide');
  await app.idle(1500);
  expect(app.shows('Topic Alpha')).toBe(true);
  expect(app.shows('Topic Alpha, on Dev Host')).toBe(false);
  expect(app.hostMarks()).toEqual([]);
});
