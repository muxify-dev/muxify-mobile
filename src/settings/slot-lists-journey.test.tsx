import { deviceSettingsStore } from '@/settings/device-settings';
import { mountApp } from '@/test-support/whole-app';

/**
 * Settings › Grip Actions and Settings › Quick Actions: the slot lists show
 * their drag handles only after Edit in the bar, and a swipe empties a slot
 * without Edit. A slot list has a fixed length, so there is no ＋.
 */

const saved = async () => deviceSettingsStore().load();

it('edits the slot lists only after Edit, and a swipe empties a slot in place', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  await app.press('Settings');
  await app.press('Grip Actions');
  await app.waitFor("11 o'clock");
  expect(app.editing()).toBe(false);
  expect(app.shows('Done')).toBe(false);

  await app.press('Edit');
  expect(app.editing()).toBe(true);
  await app.drag("9 o'clock", "11 o'clock");
  expect((await saved()).gripActions).toEqual(['quick-actions', 'go-to', 'compose']);
  await app.press('Done');
  expect(app.editing()).toBe(false);

  await app.swipeDelete("10 o'clock");
  expect((await saved()).gripActions).toEqual(['quick-actions', null, 'compose']);
  // An empty slot has nothing to delete.
  await expect(app.swipeDelete("10 o'clock")).rejects.toThrow('deleteDisabled');

  await app.swipeDelete('Bottom left');
  expect((await saved()).gripQuickTiles).toEqual(['zoom-pane', 'new-window', null, 'split-right']);

  // A page starts out of Edit each time, and Quick Actions works the same way.
  await app.back();
  await app.press('Quick Actions');
  await app.waitFor('Top left');
  expect(app.editing()).toBe(false);

  await app.press('Edit');
  expect(app.editing()).toBe(true);
  await app.press('Done');
  expect(app.editing()).toBe(false);

  await app.swipeDelete('Top right');
  expect((await saved()).quickActions?.ctrl).toEqual(['clear-screen', null, 'end-of-input', 'interrupt']);
});
