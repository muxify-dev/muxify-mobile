import { mountApp } from '@/test-support/whole-app';

/**
 * The Host order across Home and Settings, but for the drag itself, which
 * `e2e/hosts.sh` makes on the simulator: Home has a header for each saved Host in the Sessions view in their
 * order, a Host dropped in Settings → Hosts puts that order on Home, and ＋
 * Add opens the Host form.
 */

const HOSTS = ['Dev Host', 'Second Host', 'Down Host'];

it('shows the Hosts on Home in the order that Settings sets', async () => {
  const app = await mountApp({ hosts: HOSTS.map((displayName) => ({ displayName })), settings: { homeTab: 'sessions' } });
  const onHome = HOSTS.map((name) => `Collapse ${name}`);

  await app.waitFor('Collapse Down Host');
  expect(app.order(onHome)).toEqual(['Collapse Dev Host', 'Collapse Second Host', 'Collapse Down Host']);

  await app.press('Settings');
  expect(app.pathname()).toBe('/settings');
  await app.waitFor('Down Host');
  expect(app.order(HOSTS)).toEqual(['Dev Host', 'Second Host', 'Down Host']);
  // A row names its colour for VoiceOver, and a drag does not change it.
  expect(app.order(['Dev Host, blue', 'Second Host, orange', 'Down Host, green'])).toEqual(['Dev Host, blue', 'Second Host, orange', 'Down Host, green']);
  await app.drag('Dev Host', 'Down Host');
  expect(app.order(HOSTS)).toEqual(['Second Host', 'Down Host', 'Dev Host']);
  expect(app.order(['Dev Host, blue', 'Second Host, orange', 'Down Host, green'])).toEqual(['Second Host, orange', 'Down Host, green', 'Dev Host, blue']);

  await app.back();
  expect(app.pathname()).toBe('/');
  await app.waitFor('Collapse Dev Host');
  expect(app.order(onHome)).toEqual(['Collapse Second Host', 'Collapse Down Host', 'Collapse Dev Host']);

  await app.press('Settings');
  await app.press('Add Host');
  expect(app.pathname()).toBe('/host-form');
  await app.waitFor('New Host');
});
