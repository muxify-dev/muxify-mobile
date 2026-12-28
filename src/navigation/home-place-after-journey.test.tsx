import { act } from 'react-test-renderer';

import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';

/** Unpin with two Hosts: the card goes after the last card above the Bench line of both (ADR 0113). */

const topic = (id: string, label: string, sortKey: string, more: object = {}) => ({ id, label, benched: false, sortKey, ...more });

it('sends the last key of all Hosts with Unpin, and only to a Host that takes it', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  const second = app.hostServers['Second Host']!;
  await app.pushSnapshot(snapshotPush({
    topics: [topic('p', 'Pia', '2', { pinned: true }), topic('a', 'Alpha', '3'), topic('z', 'Zeta', 'c', { benched: true })], lineKey: '9',
  }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta', 'a4K'), topic('y', 'Yota', 'z', { benched: true })], lineKey: 'b' }), 'Second Host');
  await app.waitFor('Topic Beta');

  // Beta of Second Host is the last card above a line. The Benched cards have later keys and do not count.
  await app.pressInRowMenu('Topic Pia', 'Unpin');
  expect(app.hostServer.writes().at(-1)).toMatchObject({ command: { unpin: { after: 'a4K' } }, target: { topic: { id: 'p' } } });

  // A Host whose Muxify does not know `after` gets the command of before.
  await act(async () => second.become({ kind: 'live', build: 'muxify old', protocol: 2 }));
  await app.pressInRowMenu('Topic Beta', 'Pin');
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta', 'a4K', { pinned: true }), topic('d', 'Delta', '5')], lineKey: 'b' }), 'Second Host');
  await app.pressInRowMenu('Topic Beta', 'Unpin');
  expect(second.writes().at(-1)).toMatchObject({ command: { unpin: {} } });
  expect(JSON.stringify(second.writes())).not.toContain('after');
});
