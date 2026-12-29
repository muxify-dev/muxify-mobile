import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { ScreenNotice } from '@/domain/screen-notice';

import { useTerminalResult } from './terminal-result';

jest.mock('./react-sheet', () => ({ ReactSheet: 'Sheet' }));
jest.mock('@/settings/settings-context', () => ({ useSettings: () => ({}) }));

let shown: ReturnType<typeof useTerminalResult>;
let tree: ReactTestRenderer;
function Screen({ items, pane = '%1' }: { items: ScreenNotice[]; pane?: string }) {
  const view = useTerminalResult(items, ['host', 'session', pane]);
  React.useLayoutEffect(() => { shown = view; });
  return null;
}
const send = jest.fn();
const message = (at: number, disabled = false): ScreenNotice => ({
  kind: 'event', key: 'held-keys', at, title: 'private draft', code: true, reason: 'The program changed',
  close: { by: 'action', actions: [{ id: 'send', label: 'Send', onPress: send, disabled }] },
});
function tap() {
  const line = shown.line;
  if (line?.kind !== 'problem') throw new Error('No action in the title');
  act(() => line.more.actions[0]!.onPress());
}
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});
it('keeps the draft out of the title and requires a new review for a replacement', () => {
  act(() => { tree = create(<Screen items={[message(10)]} />); });
  expect(shown.line?.text).toBe('Message not sent · Review');
  expect(shown.result).toBeNull();
  tap();
  expect(shown.result?.title).toBe('private draft');
  act(() => tree.update(<Screen items={[message(10, true)]} />));
  expect(shown.result?.close.actions[0]?.disabled).toBe(true);
  act(() => tree.update(<Screen items={[message(11)]} />));
  expect(shown.result).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it('reports a lost paste and opens the reason without dismissing it', () => {
  const onClose = jest.fn();
  const lost: ScreenNotice = { kind: 'event', key: 'held-keys', at: 1, title: 'A paste was not sent. Paste it again.',
    close: { by: 'x', actions: [], onClose } };
  act(() => { tree = create(<Screen items={[lost]} />); });
  expect(shown.line?.text).toBe('Paste not sent · Review');
  tap();
  expect(shown.result).toBe(lost);
  expect(onClose).not.toHaveBeenCalled();
});
it('expires a copy result at the original deadline even after another render', () => {
  jest.useFakeTimers({ now: 0 });
  const copied: ScreenNotice = { kind: 'note', key: 'copy', at: 0, title: 'Copied', onGone: jest.fn() };
  act(() => { tree = create(<Screen items={[copied]} />); });
  expect(shown.line?.text).toBe('Copied');
  act(() => { jest.advanceTimersByTime(3999); tree.update(<Screen items={[copied]} />); });
  expect(copied.onGone).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(1); });
  expect(copied.onGone).toHaveBeenCalledTimes(1);
});

it('requires a new review for the same draft on a different Pane', () => {
  act(() => { tree = create(<Screen items={[message(10)]} />); });
  tap();
  expect(shown.result?.title).toBe('private draft');
  act(() => tree.update(<Screen items={[message(10)]} pane="%2" />));
  expect(shown.result).toBeNull();
});
