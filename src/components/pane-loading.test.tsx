import React from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { systemClock } from '@/lib/clock';
import { PaneLoading, usePaneLoading } from './pane-loading';

function Panes({ visible }: { visible: boolean | symbol }) {
  const animation = usePaneLoading(visible);
  return (
    <>
      <PaneLoading animation={animation} color="#fff" />
      <PaneLoading animation={animation} color="#fff" />
    </>
  );
}

let renderer: ReactTestRenderer;
const frames = () => renderer.root.findAllByType(Text).map((text) => text.props.children as string);
async function resize(width: number, height: number) {
  await act(async () => {
    for (const pane of renderer.root.findAllByType(View)) {
      pane.props.onLayout({ nativeEvent: { layout: { width, height } } });
    }
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('shares a pick across Panes and stops the clock when the switch ends', async () => {
  const after = jest.spyOn(systemClock, 'after');
  const picks = () => renderer.root.findAllByType(PaneLoading).map((pane) => pane.props.animation);
  await act(async () => { renderer = create(<Panes visible />); });
  await resize(400, 400);
  const [pick, other] = picks();
  expect(pick).toBe(other);
  const [first, second] = frames();
  expect(first).toEqual(second);
  expect(first.split('\n')).toHaveLength(13);
  expect(first.endsWith('█')).toBe(true);
  await act(async () => { jest.advanceTimersByTime(400); });
  for (const frame of frames()) {
    expect(frame.slice(0, -1)).toBe(first.slice(0, -1));
    expect(frame.endsWith('█')).toBe(false);
  }
  await act(async () => renderer.update(<Panes visible={false} />));
  const ticks = after.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(800); });
  expect(after).toHaveBeenCalledTimes(ticks);
  await act(async () => renderer.update(<Panes visible />));
  const [next] = picks();
  expect(next).not.toBe(pick);
  const replacement = Symbol();
  await act(async () => renderer.update(<Panes visible={replacement} />));
  const [newer, shared] = picks();
  expect(newer).not.toBe(next);
  expect(shared).toBe(newer);
  await act(async () => renderer.update(<Panes visible={replacement} />));
  expect(picks()[0]).toBe(newer);
});

it('uses the core’s short line when only one row fits', async () => {
  await act(async () => { renderer = create(<Panes visible />); });
  await resize(300, 20);
  expect(frames()).toEqual(['reading the pane█', 'reading the pane█']);
});

it('advances both Panes on the same clock when motion is enabled', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const after = jest.spyOn(systemClock, 'after');
  await act(async () => { renderer = create(<Panes visible />); });
  await resize(400, 400);
  const [first] = frames();
  after.mockClear();
  await act(async () => { jest.advanceTimersByTime(500); });
  expect(after).toHaveBeenCalledTimes(10);
  expect(frames()[0]).not.toBe(first);
  expect(frames()[1]).toBe(frames()[0]);
});
