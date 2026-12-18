import { mountApp } from '@/test-support/whole-app';
import { snapshotPush } from '@/test-support/fake-host-server';
import { protocolFrames } from '@/test-support/protocol-frames';

/**
 * Go to and ＋ on Home with two Hosts: Go to searches every open Host, one
 * group for each in the Settings order, each ranked by its own Host; ＋ asks
 * for the Host first.
 */

const ranked = protocolFrames('6-go-to')[3]!.end.ok;
const topicRow = ranked.sections[0].rows[0];
/** Second Host's answer: one Topic, "Ship docs". */
const secondAnswer = { sections: [{ id: 'topics', title: null, rows: [{ ...topicRow, title: { text: 'Ship docs', marks: [] } }] }] };

const topic = (id: string, label: string) => ({ id, label, benched: false });

it('lists each open Host\'s Go to in its own group, and ＋ asks for the Host first', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }], servers: ['Second Host'] });
  app.hostServer.on.go_to = () => ranked;
  app.hostServers['Second Host']!.on.go_to = () => secondAnswer;
  await app.pushSnapshot(snapshotPush({ topics: [topic('a', 'Alpha')], sessions: [{ id: '$0', name: 'dev-session' }] }));
  await app.pushSnapshot(snapshotPush({ topics: [topic('b', 'Beta')], sessions: [{ id: '$1', name: 'second-session' }] }), 'Second Host');
  await app.waitFor('Topic Alpha');
  expect(app.searchBar.placeholder()).toBe('Go to');

  // One group for each Host, in the Settings order, as each Host ranks it.
  await app.searchBar.focus();
  await app.waitFor('Topic Ship docs');
  expect(app.order(['Topic Ship docs', 'Go to on Second Host', 'Topic Ship music', 'Go to on Dev Host'])).toEqual([
    'Go to on Dev Host', 'Topic Ship music', 'Go to on Second Host', 'Topic Ship docs',
  ]);
  await app.searchBar.type('ship');
  expect(app.hostServer.requests.at(-1)).toEqual({ go_to: { query: 'ship' } });
  expect(app.hostServers['Second Host']!.requests.at(-1)).toEqual({ go_to: { query: 'ship' } });
  await app.searchBar.cancel();
  expect(app.shows('Go to on Dev Host')).toBe(false);
  await app.waitFor('Topic Alpha');

  // ＋ New Topic asks for the Host, then goes on to its sheet.
  await app.pressIn('New', 'New Topic');
  expect(app.pathname()).toBe('/choose-host');
  await app.press('On Second Host');
  expect(app.pathname()).toBe('/new-topic');
  await app.back();
  expect(app.pathname()).toBe('/');

  // ＋ New Session at a folder asks for the Host, then lists only its folders.
  await app.pressIn('New', 'New Session at a folder');
  expect(app.pathname()).toBe('/choose-host');
  await app.press('On Second Host');
  expect(app.pathname()).toBe('/');
  expect(app.searchBar.placeholder()).toBe('New Session at a folder');
  await app.waitFor('Go to on Second Host');
  expect(app.shows('Go to on Dev Host')).toBe(false);
  await app.searchBar.cancel();

  // A pick of a folder on Home makes a Session there, on that Host.
  await app.searchBar.focus();
  await app.press('Folder /code/music');
  expect(app.hostServer.requests.some((r) => (r as { environment?: { command: { new_session?: { directory: string } } } }).environment?.command.new_session?.directory === '/code/music')).toBe(true);
  expect(app.pathname()).toBe('/terminal');
  await app.back();
  expect(app.pathname()).toBe('/');

  // A collapsed Host has no group in the Sessions view. Collapse is a Sessions view choice.
  await app.select('Home view', 'sessions');
  await app.press('Collapse Second Host');
  await app.searchBar.focus();
  await app.waitFor('Go to on Dev Host');
  expect(app.shows('Go to on Second Host')).toBe(false);
  await app.searchBar.cancel();

  // The Board view has no collapse: Go to searches every shown Host there.
  await app.select('Home view', 'board');
  await app.searchBar.focus();
  await app.waitFor('Go to on Dev Host');
  await app.waitFor('Go to on Second Host');
});
