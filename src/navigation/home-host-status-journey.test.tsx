import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** A Host that is not live shows it on its own cards and in the bar's status button, and adds no row to the list (ADR 0087). */

const topic = (id: string, label: string, state?: string) => ({ id, label, benched: false, ...(state ? { state } : {}) });
const SAVED = [{ host: 'Down Host', snapshot: snapshotPush({ topics: [topic('c', 'Cached', 'empty')] }) }];

it('puts the state in the icon slot of the Host\'s cards, with Try again in their menu and no line in the list', async () => {
  const app = await mountApp({
    hosts: [{ displayName: 'Dev Host' }, { displayName: 'Down Host' }],
    unreachable: ['Down Host'],
    servers: ['Down Host'],
    listings: SAVED,
  });
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')] }));
  await app.waitFor('Host status');

  expect(await app.symbolsIn('Topic Cached, on Down Host')).toContain('exclamationmark.triangle.fill');
  expect(await app.symbolsIn('Topic Alpha')).not.toContain('exclamationmark.triangle.fill');
  // VoiceOver reads the state after the label of the card, which the glyph shows to the eye only.
  expect(await app.spokenValueOf('Topic Cached, on Down Host')).toMatch(/^Could not reach Down Host/);
  expect(await app.spokenValueOf('Topic Alpha')).toBeNull();
  // The menu's state section names the Host once, as the status button's item does.
  expect(await app.menuTitles('Topic Cached, on Down Host')).toEqual(['Could not reach Down Host']);
  // No line of the list says the state.
  expect(app.shows('Could not reach Down Host')).toBe(false);

  app.ssh.down.delete('Down Host');
  const dialed = app.ssh.dialed.length;
  await app.pressInRowMenu('Topic Cached, on Down Host', 'Try Down Host again');
  await app.idle(100);
  expect(app.ssh.dialed.length).toBeGreaterThan(dialed);
});
