import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * Unread on visit for an Empty Topic, as the last step of
 * `e2e/unread-on-visit.sh` walks it on the simulator: a tap on the card of
 * Bay, an Unread Empty Topic, opens Add a Session, the phone's Empty Topic
 * page. That visit asks the Host Server to make Bay read, and when the Host
 * pushes the change, the card on the Host Screen has no mark.
 */

const bay = (mark?: string) => ({ id: 'bay', label: 'Bay', state: 'empty', benched: false, mark });

it('makes an Empty Topic read when its card opens Add a Session, and the card loses its mark', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  app.hostServer.streams.snapshot = [snapshotPush({ topics: [bay('unread')] })];

  await app.press('Host Dev Host');
  expect(await app.symbolsIn('Topic Bay')).toContain('circle.fill');

  await app.press('Topic Bay');
  expect(app.pathname()).toBe('/topic-add-session');
  await app.waitFor('Search folders');
  expect(app.hostServer.requests).toContainEqual({ mark_read: { topics: ['bay'] } });

  await app.pushSnapshot(snapshotPush({ topics: [bay()] }));
  await app.press('Cancel');
  await app.waitFor('Host Options');
  expect(await app.symbolsIn('Topic Bay')).not.toContain('circle.fill');
});
