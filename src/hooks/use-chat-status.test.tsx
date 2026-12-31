import { act, renderHook } from '@testing-library/react-native';

import { systemClock } from '@/lib/clock';
import type { TestClock } from '@/lib/test-clock';

import { useChatStatus } from './use-chat-status';

jest.mock('@/lib/clock', () => ({
  ...jest.requireActual('@/lib/clock'),
  systemClock: jest.requireActual('@/lib/test-clock').createTestClock(Date.now()),
}));

type Props = Parameters<typeof useChatStatus>[0];

const retry = jest.fn();
const failed = { isPending: false, error: { reason: 'no answer' }, retry };
const pending = { isPending: true, error: null, retry };
const base: Props = { chatKey: 'one', shown: true, read: pending, loading: false, adapter: null, review: () => {} };
const after = (ms: number) => act(async () => { (systemClock as TestClock).advance(ms); });
const start = (props: Partial<Props>) => renderHook((next: Props) => useChatStatus(next), { initialProps: { ...base, ...props } });

beforeEach(() => retry.mockClear());

it('says that a read is slow after half a second, and only counts the time that the user sees the chat', async () => {
  const chat = await start({ shown: false });
  await after(5000);
  expect(chat.result.current).toBeUndefined();
  await chat.rerender(base);
  await after(400);
  expect(chat.result.current).toBeUndefined();
  await after(200);
  expect(chat.result.current).toMatchObject({ kind: 'busy', text: 'Loading earlier…' });
});

it('says "Still trying…" 8 s after a tap on Try again', async () => {
  const chat = await start({ read: failed });
  const line = chat.result.current;
  if (line?.kind !== 'problem') throw new Error('no failed read');
  await act(async () => line.more.actions[0]!.onPress());
  await chat.rerender({ ...base, read: pending });
  expect(chat.result.current?.text).toBe('Trying again…');
  await after(8000);
  expect(chat.result.current?.text).toBe('Still trying…');
  expect(retry).toHaveBeenCalledTimes(1);
});

it('forgets a retry when another chat shows, so its failed read can be tried at once', async () => {
  const chat = await start({ read: failed });
  const tap = async () => {
    const line = chat.result.current;
    if (line?.kind !== 'problem') throw new Error(`no failed read: ${line?.text}`);
    await act(async () => line.more.actions[0]!.onPress());
  };
  await tap();
  expect(chat.result.current?.text).toBe('Trying again…');
  await chat.rerender({ ...base, chatKey: 'two', read: failed });
  expect(chat.result.current?.text).toBe('Read failed · Try again');
  await tap();
  expect(retry).toHaveBeenCalledTimes(2);
});
