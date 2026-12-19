import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('draws the name of every Host but the first on its cards while two Hosts are on Home, and no name with one', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')] }), 'Second Host');
  // VoiceOver names the Host on every card, the first Host's too.
  await app.waitFor('Topic Alpha, on Dev Host');
  await app.waitFor('Topic Beta, on Second Host');
  expect(await app.textsIn('Topic Alpha, on Dev Host')).not.toContain('Dev Host');
  expect(await app.textsIn('Topic Beta, on Second Host')).toContain('Second Host');

  await app.pressIn('Second Host', 'Hide');
  await app.idle(1500);
  expect(await app.textsIn('Topic Alpha')).not.toContain('Dev Host');
  expect(app.shows('Topic Alpha, on Dev Host')).toBe(false);
});
