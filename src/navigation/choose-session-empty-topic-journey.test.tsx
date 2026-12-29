import { mountApp } from '@/test-support/whole-app';
import { topicPush } from '@/test-support/fake-host-server';

/**
 * Choose a Session for a Session that is gone, in a Topic: when the Topic has
 * no Session left, it opens Add a Session for that Topic, as the Empty
 * Topic's card on the Host Screen does, so the Session made there goes into
 * the Topic. An explicit reconnect to a Last Place in Bay, whose last Session is gone,
 * stops at "Looking for the Session" and offers Choose a Session.
 */

it('opens Add a Session for the Topic when Choose a Session finds the Topic Empty', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }],
    settings: { reconnectOnStart: true },
    at: ([host]) => `/terminal?hostId=${host!.id}&session=api/bay&reconnect=1&topicId=bay`,
    lastPlace: { host: 'Dev Host', session: 'api/bay', topicId: 'bay' },
  });
  app.hostServer.pushes.topic = topicPush('bay', 'Bay');

  await app.waitFor('api/bay is no longer on Dev Host');
  await app.press('Choose a Session');

  await app.waitFor('Search folders');
  expect(app.pathname()).toBe('/topic-add-session');
  expect(app.hostServer.requests).toContainEqual({ mark_read: { topics: ['bay'] } });
  expect(app.shows('Close Choose')).toBe(false);
});
