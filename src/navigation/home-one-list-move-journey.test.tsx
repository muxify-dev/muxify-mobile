import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/**
 * A card moves next to a card of another Host: the phone takes a sort key
 * between the two cards it lands between and sends it to the Host of the card
 * that moves (ADR 0082).
 */

const topic = (id: string, label: string, sortKey: string) => ({ id, label, benched: false, sortKey });

it('sends put_card with a key between the two neighbours to the Host of the card', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha', '3'), topic('c', 'Gamma', '7')], lineKey: '9' }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta', '5'), topic('d', 'Delta', '2')], lineKey: '9' }), 'Second Host');
  await app.waitFor('Topic Gamma');
  await app.waitFor('Topic Delta');

  // Cancel is in the bar, which stays on screen while the list scrolls.
  await app.pressInRowMenu('Topic Alpha', 'Move…');
  await app.press('Cancel Move');
  expect(app.shows('Move below Beta')).toBe(false);

  await app.pressInRowMenu('Topic Alpha', 'Move…');
  await app.press('Move below Beta');

  expect(app.hostServers['Second Host']!.writes()).toEqual([]);
  // Dev Host's own Host Server gets it: Alpha lives there, and its new place is between Beta ('5') and Gamma ('7').
  const [write, ...rest] = app.hostServer.writes().map((sent) => sent.command as { put_card: { key: string } });
  expect(rest).toEqual([]);
  expect(write!.put_card.key > '5' && write!.put_card.key < '7').toBe(true);
});
