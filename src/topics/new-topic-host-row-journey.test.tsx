import { mountApp } from '@/test-support/whole-app';
import { refused } from '@/test-support/fake-host-server';

/** New Topic with two Hosts: the Host row picks where the Topic goes, until it is made (ADR 0112). */

const TITLE = 'Fix login';

it('starts on the first Host, and makes the Topic on the Host you pick with the same title', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  const second = app.hostServers['Second Host']!;
  const create = { version: 2, command: { create: { title: TITLE } }, request: expect.any(String) };
  app.hostServer.answer = () => { throw refused('The Config is locked.', 'store_busy'); };
  second.answer = () => ({ changed: { created: true, topic_id: 'made' } });

  await app.waitFor('Settings');
  await app.pressIn('New', 'New Topic');
  expect(app.pathname()).toBe('/new-topic');
  await app.waitFor('Host');

  // The first Host refuses. Its reason goes when another Host is picked, and the title stays.
  await app.fill('Topic title', TITLE);
  await app.press('Create');
  await app.waitFor('Try again');
  expect(app.hostServer.writes()).toEqual([create]);
  await app.select('Host', app.hosts[1]!.id);
  expect(app.shows('Try again')).toBe(false);
  await app.press('Create');
  expect(second.writes()).toEqual([create]);

  // The Topic is on its Host now: the folders are that Host's, and the Host row is gone.
  await app.waitFor('Search folders');
  expect(app.shows('Host')).toBe(false);
  expect(second.requests).toContainEqual({ session_paths: {} });
});
