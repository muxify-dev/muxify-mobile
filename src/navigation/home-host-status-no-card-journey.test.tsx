import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';
import { fireEvent, screen } from 'expo-router/testing-library';

/** A Host that is not live shows it on its own cards and in the line below Hosts, and adds no row to the list (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });
it('shows a Host that has no card on screen in the title only', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Never Host' }], unreachable: ['Never Host'], servers: ['Never Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.idle(60000);
  await app.waitFor('No answer · Try now');

  expect(app.shows('Topic Alpha')).toBe(true);
  expect(app.shows('Try Never Host again')).toBe(false);
  app.ssh.down.delete('Never Host');
  await fireEvent.press(screen.getByTestId('hosts-title'));
  await app.idle(1000);
  await app.pushSnapshot(snapshotPush({ topics: [topic('n', 'Fresh')] }), 'Never Host');
  await app.waitFor('Topic Fresh, on Never Host');
  expect(app.shows('No answer · Try now')).toBe(false);
});
