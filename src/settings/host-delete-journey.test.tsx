import { Alert, type AlertButton } from 'react-native';

import { deviceHostStore } from '@/storage/device-store';
import { mountApp } from '@/test-support/whole-app';

/**
 * Delete Host, in the row's menu on the Hosts page and at the bottom of the
 * Host form: both ask first with the same Alert, and only Delete deletes.
 */

/** Answers the next Alert with the button that has the words, and gives back its title. */
function answerAlert(words: 'Cancel' | 'Delete'): () => string | null | undefined {
  let title: string | null | undefined;
  jest.spyOn(Alert, 'alert').mockImplementationOnce((given, _message, buttons?: AlertButton[]) => {
    title = given;
    buttons?.find((button) => button.text === words)?.onPress?.();
  });
  return () => title;
}

const savedNames = async () => (await deviceHostStore().load()).hosts.map((host) => host.displayName);

it('deletes a Host from its menu and from its form, only after Delete in the Alert', async () => {
  const app = await mountApp({ hosts: [{ displayName: 'Dev Host' }, { displayName: 'Second Host' }, { displayName: 'Third Host' }] });
  await app.press('Settings');
  await app.press('Hosts');

  answerAlert('Cancel');
  await app.pressInRowMenu('Third Host', 'Delete Host');
  expect(await savedNames()).toEqual(['Dev Host', 'Second Host', 'Third Host']);
  expect(app.shows('Third Host')).toBe(true);

  const fromMenu = answerAlert('Delete');
  await app.pressInRowMenu('Third Host', 'Delete Host');
  expect(fromMenu()).toBe('Delete Third Host?');
  expect(await savedNames()).toEqual(['Dev Host', 'Second Host']);
  expect(app.shows('Third Host')).toBe(false);

  await app.press('Second Host');
  expect(app.pathname()).toBe('/host-form');
  const fromForm = answerAlert('Delete');
  await app.press('Delete Host');
  expect(fromForm()).toBe('Delete Second Host?');
  expect(app.pathname()).toBe('/hosts');
  expect(await savedNames()).toEqual(['Dev Host']);
  expect(app.shows('Second Host')).toBe(false);

  await app.back();
  expect(await app.spokenValueOf('Hosts')).toBe('1');
});
