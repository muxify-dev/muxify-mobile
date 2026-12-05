import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * New Topic across the screens, as `e2e/new-topic.ad` walks it on the
 * simulator: Home, the Host Screen, the New Topic sheet and its folder step,
 * back to the Host Screen with the new Topic's card, and Add a Session from
 * that card.
 */

const TITLE = "e2e New Topic it's";
const WORK = { name: 'work', color: { light: '#5e8c6a', dark: '#7fa88a' } };

it('makes a Topic with a Tag from the ＋ menu, and its card opens Add a Session', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  const [host] = app.hosts;
  app.hostServer.streams.snapshot = [{ ...snapshotPush(), tags: [WORK] }];
  app.hostServer.answer = () => ({ changed: { created: true, topic_id: 'made' } });

  await app.press('Host Dev Host');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor('Host Options');

  // A Host Server serves Go to, so its bar has the ＋ menu, with New Topic.
  await app.press('New');
  expect(app.shows('New Session at a folder')).toBe(true);
  await app.press('New Topic');
  expect(app.pathname()).toBe('/new-topic');
  await app.fill('Topic title', TITLE);
  await app.press('Tag #work');
  await app.press('Create');
  expect(app.hostServer.writes()).toEqual([
    { version: 2, command: { create: { title: TITLE, tags: ['work'] } }, request: expect.any(String) },
  ]);

  // The same sheet goes on to its folder step.
  await app.waitFor('Add a Session');
  await app.waitFor('Search folders');
  expect(app.pathname()).toBe('/new-topic');
  await app.press('Add later');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);

  await app.pushSnapshot({ ...snapshotPush({ topics: [{ id: 'made', label: TITLE, benched: false }] }), tags: [WORK] });
  await app.press(`Topic ${TITLE}`);
  expect(app.pathname()).toBe('/topic-add-session');
  await app.waitFor('Add a Session');
  await app.waitFor('Search folders');

  await app.press('Cancel');
  expect(app.pathname()).toBe(`/hosts/${host!.id}`);
  await app.waitFor(`Topic ${TITLE}`);
});
