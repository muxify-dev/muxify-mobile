import { mountApp } from '@/test-support/whole-app';

/**
 * The Host order across Home and Settings, as `e2e/hosts.sh` walks it on the
 * simulator, but for the drag itself: Home lists the saved Hosts in their
 * order, a Host dropped in Settings → Hosts puts that order on Home, and ＋ Add
 * opens the Host form.
 */

const HOSTS = ['Dev Host', 'Second Host', 'Down Host'];

it('shows the Hosts on Home in the order that Settings sets', async () => {
  const app = await mountApp({ hosts: HOSTS.map((displayName) => ({ displayName })) });
  const onHome = HOSTS.map((name) => `Host ${name}`);

  await app.waitFor('Host Down Host');
  expect(app.order(onHome)).toEqual(['Host Dev Host', 'Host Second Host', 'Host Down Host']);

  await app.press('Settings');
  expect(app.pathname()).toBe('/settings');
  await app.waitFor('Down Host');
  expect(app.order(HOSTS)).toEqual(['Dev Host', 'Second Host', 'Down Host']);
  await app.drag('Dev Host', 'Down Host');
  expect(app.order(HOSTS)).toEqual(['Second Host', 'Down Host', 'Dev Host']);

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Host Dev Host');
  expect(app.order(onHome)).toEqual(['Host Second Host', 'Host Down Host', 'Host Dev Host']);

  await app.press('Settings');
  await app.press('Add Host');
  expect(app.pathname()).toBe('/host-form');
  await app.waitFor('New Host');
});
