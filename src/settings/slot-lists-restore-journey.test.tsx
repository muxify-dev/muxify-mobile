import { Alert, type AlertButton } from 'react-native';
import { act } from 'react-test-renderer';

import { deviceSettingsStore } from '@/settings/device-settings';
import { mountApp } from '@/test-support/whole-app';

/**
 * Settings › Grip Actions and Settings › Quick Actions: the red Restore rows
 * at the bottom ask before they put a slot list back to its defaults, as the
 * user's own choices in it go.
 */

const saved = async () => deviceSettingsStore().load();

it('asks before a Restore row puts a slot list back to its defaults, and Cancel keeps it', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const asked = () => alert.mock.calls.at(-1)![0];
  const answer = async (text: string) => {
    const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
    await act(async () => buttons.find((each) => each.text === text)!.onPress?.());
  };
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }] });
  await app.press('Settings');
  await app.press('Grip Actions');
  await app.swipeDelete("10 o'clock");
  const rows = ["11 o'clock", 'Top left', 'Restore Fan slots', 'Restore Quick actions'];
  expect(app.order(rows)).toEqual(rows);

  await app.press('Restore Fan slots');
  expect(asked()).toBe('Restore the default Fan slots?');
  await answer('Cancel');
  expect((await saved()).gripActions).toEqual(['go-to', null, 'quick-actions']);
  await app.press('Restore Fan slots');
  await answer('Restore');
  expect((await saved()).gripActions).toEqual(['go-to', 'compose', 'quick-actions']);

  await app.swipeDelete('Top left');
  await app.press('Restore Quick actions');
  expect(asked()).toBe('Restore the default Quick actions?');
  await answer('Restore');
  expect((await saved()).gripQuickTiles).toBeUndefined();

  await app.back();
  await app.press('Quick Actions');
  await app.swipeDelete('Top right');
  await app.press('Restore defaults');
  expect(asked()).toBe('Restore the default Control grid?');
  await answer('Restore');
  expect((await saved()).quickActions?.ctrl).toEqual(['clear-screen', 'interrupt-twice', 'end-of-input', 'interrupt']);
  alert.mockRestore();
});
