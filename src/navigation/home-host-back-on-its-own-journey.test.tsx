import { snapshotPush } from '@/test-support/fake-host-server';
import { mountApp } from '@/test-support/whole-app';

/** While Home is in focus, a Host that did not answer is held again after the Link Watch's Backoff (at once, then 1, 2, 5, 10 and 30 s), so a Host that is back clears its Host Problem with no tap (ADR 0090). */

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('tries a Host that did not answer again by itself, and clears the Host Problem when it answers', async () => {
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

  // A try that fails again changes nothing on screen: the same state, the same rows.
  const dials = app.ssh.dialed.length;
  await app.idle(60_000);
  expect(app.ssh.dialed.length).toBeGreaterThan(dials);
  expect(app.shows('No answer · Try now')).toBe(true);
  expect(await app.symbolsIn('Topic Cached')).not.toContain('exclamationmark.triangle.fill');
  expect(app.order(['Topic Alpha', 'Topic Cached'])).toEqual(rows);

  // The Host answers with the Topics it had, so a row that moved would be the try's.
  app.hostServers['Down Host']!.streams.snapshot = [snapshotPush({ topics: [topic('c', 'Cached')] })];
  app.ssh.down.delete('Down Host');
  await app.idle(60_000);

  expect(app.shows('No answer · Try now')).toBe(false);
  expect(await app.symbolsIn('Topic Cached')).not.toContain('exclamationmark.triangle.fill');
  expect(app.order(['Topic Alpha', 'Topic Cached'])).toEqual(rows);
});
