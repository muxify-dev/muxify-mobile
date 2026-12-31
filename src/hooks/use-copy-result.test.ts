import { act, renderHook } from '@testing-library/react-native';
import { setStringAsync } from 'expo-clipboard';

import { useCopyResult } from './use-copy-result';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

it('only changes the row that copied the Log and ignores a late answer from another row', async () => {
  jest.useFakeTimers();
  let resolve!: (ok: boolean) => void;
  jest.mocked(setStringAsync).mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
    .mockRejectedValueOnce(new Error('Clipboard unavailable')).mockResolvedValueOnce(true);
  const { result, unmount } = await renderHook(useCopyResult);
  let first!: Promise<void>;
  await act(() => { first = result.current.copy('one', 'before'); });
  await act(async () => { await result.current.copy('two', 'after'); });
  await act(async () => { resolve(true); await first; });
  expect(result.current.feedback('one')).toBeNull();
  expect(result.current.feedback('two')?.text).toBe('Copy failed');
  await act(async () => { await result.current.copy('two', 'again'); });
  expect(result.current.feedback('two')?.text).toBe('Log copied');
  await act(() => jest.advanceTimersByTime(4000));
  expect(result.current.feedback('two')).toBeNull();
  await unmount();
  jest.useRealTimers();
});
