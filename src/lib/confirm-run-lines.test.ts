import { Alert, type AlertButton, type AlertOptions } from 'react-native';

import { confirmRunLines } from './confirm-run-lines';

/** Asks, and answers the alert as the user does: a button by its text, or a dismiss. */
async function answer(pick: string | 'dismiss'): Promise<boolean> {
  let buttons: AlertButton[] = [];
  let options: AlertOptions | undefined;
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, given, given2) => {
    buttons = given ?? [];
    options = given2;
  });
  const asked = confirmRunLines();
  if (pick === 'dismiss') options?.onDismiss?.();
  else buttons.find((button) => button.text === pick)?.onPress?.();
  return asked;
}

afterEach(() => jest.restoreAllMocks());

it('asks before the paste, with Cancel and Paste', async () => {
  const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  void confirmRunLines();
  expect(spy).toHaveBeenCalledWith('Paste more than one line?', expect.any(String),
    [expect.objectContaining({ text: 'Cancel' }), expect.objectContaining({ text: 'Paste' })], expect.anything());
});

it('pastes only on Paste, and nothing on Cancel or a dismiss', async () => {
  expect(await answer('Paste')).toBe(true);
  expect(await answer('Cancel')).toBe(false);
  expect(await answer('dismiss')).toBe(false);
});
