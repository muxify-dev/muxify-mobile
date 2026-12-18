import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

const topic = (id: string, label: string, sortKey: string) => ({ id, label, benched: false, sortKey });

it('sends put_card with a key between the two neighbours to the Host of the card', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha', '3'), topic('c', 'Gamma', '7')], lineKey: '9' }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta', '5'), topic('d', 'Delta', '2')], lineKey: '9' }), 'Second Host');
  await app.waitFor('Topic Gamma');
  await app.waitFor('Topic Delta');

  await app.pressInRowMenu('Topic Alpha', 'Move…');
  await app.press('Cancel Move');
  expect(app.shows('Move below Beta')).toBe(false);

  await app.pressInRowMenu('Topic Alpha', 'Move…');
  await app.press('Move below Beta');

  expect(app.hostServers['Second Host']!.writes()).toEqual([]);
  const [write, ...rest] = app.hostServer.writes().map((sent) => sent.command as { put_card: { key: string } });
  expect(rest).toEqual([]);
  expect(write!.put_card.key > '5' && write!.put_card.key < '7').toBe(true);
});
