import { mountApp } from '@/test-support/whole-app';

/**
 * Settings › Hosts: Settings counts the Hosts, Edit and ＋ share the bar of the
 * Hosts page, the row's menu hides a Host on Home, and the switch in the Host
 * form shows it again on Save. A new Host's form has no switches.
 */

it('counts the Hosts, edits the list from the bar, and hides and shows a Host on Home', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }] });
  await app.press('Settings');
  expect(await app.spokenValueOf('Hosts')).toBe('2');
  await app.press('Hosts');
  expect(app.order(['Second Host', 'Dev Host'])).toEqual(['Dev Host', 'Second Host']);

  await app.press('Edit');
  expect(app.shows('Done')).toBe(true);
  // ＋ waits until the list is done with.
  expect(app.shows('Add Host')).toBe(false);
  await app.press('Done');
  expect(app.shows('Add Host')).toBe(true);

  await app.pressInRowMenu('Second Host', 'Hide on Home');
  expect(await app.spokenValueOf('Second Host')).toBe('Hidden, second-host.local');
  await app.press('Second Host');
  await app.toggle('Show Second Host on Home', true);
  await app.press('Save');
  expect(await app.spokenValueOf('Second Host')).toBe('second-host.local');

  await app.press('Add Host');
  await app.waitFor('New Host');
  expect(app.shows('On')).toBe(false);
  expect(app.shows('Show on Home')).toBe(false);
  expect(app.shows('Delete Host')).toBe(false);
});
