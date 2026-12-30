import { act } from 'react-test-renderer';

export async function finishStatus() {
  await act(async () => { jest.advanceTimersByTime(1000); });
}

/** Allow Saving and then the first automatic Check to finish. */
export async function automaticCheck() {
  await finishStatus();
  await finishStatus();
}
