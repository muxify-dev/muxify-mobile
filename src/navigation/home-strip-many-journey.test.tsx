import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Two Hosts that are not live share the one strip line, which names them and
 * has Details, where each Host has its own Try again (ADR 0082).
 */

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('names the Hosts that are not live in one line, and lists each with its Try again in Details', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Down One' }, { displayName: 'Down Two' }],
    unreachable: ['Down One', 'Down Two'],
    servers: ['Down One', 'Down Two'],
    listings: [
      { host: 'Down One', snapshot: snapshotPush({ topics: [topic('c', 'Cached One')] }) },
      { host: 'Down Two', snapshot: snapshotPush({ topics: [topic('e', 'Cached Two')] }) },
    ],
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));

  await app.waitFor('Down One, Down Two · Not updated');
  // The saved cards stay in the one list, and no Host has a line of its own.
  expect(app.shows('Topic Cached One')).toBe(true);
  expect(app.shows('Topic Cached Two')).toBe(true);
  expect(app.shows('Try Down One again')).toBe(false);
  expect(app.shows('Dev Host · Not updated')).toBe(false);

  app.ssh.down.delete('Down One');
  await app.pressIn('Host details', 'Down One · Could not reach Down One · Try again');
  await app.pushSnapshot(snapshotPush({ topics: [topic('c', 'Cached One'), topic('d', 'Fresh One')] }), 'Down One');
  await app.waitFor('Topic Fresh One');
  // One Host is back: the line is the one Host's own.
  await app.waitFor('Could not reach Down Two');
  expect(app.shows('Try Down Two again')).toBe(true);
});
