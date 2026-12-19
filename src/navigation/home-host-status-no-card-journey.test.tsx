import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that is not live shows it on its own cards and in the bar's status button, and adds no row to the list (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });
it('shows a Host that has no card on screen in the status button only', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Never Host' }], unreachable: ['Never Host'], servers: ['Never Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.waitFor('Host status');

  expect(app.shows('Topic Alpha')).toBe(true);
  expect(app.shows('Try Never Host again')).toBe(false);
  app.ssh.down.delete('Never Host');
  await app.pressIn('Host status', 'Could not reach Never Host · Try again');
  await app.pushSnapshot(snapshotPush({ topics: [topic('n', 'Fresh')] }), 'Never Host');
  await app.waitFor('Topic Fresh, on Never Host');
  expect(app.shows('Host status')).toBe(false);
});
