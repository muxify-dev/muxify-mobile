import React from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { systemClock } from '@/lib/clock';
import { LoadingPass, PaneLoading, usePaneLoading } from './pane-loading';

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
  await act(async () => { jest.advanceTimersByTime(200); });
  expect(after).toHaveBeenCalledTimes(4);
  expect(frames()[0]).not.toBe(first);
  expect(frames()[1]).toBe(frames()[0]);
});

function Switch({ token, interrupt }: { token: symbol | null; interrupt?: boolean }) {
  const animation = usePaneLoading(token ?? false);
  return (
    <LoadingPass animation={animation} interrupt={interrupt}>
      {animation ? <PaneLoading animation={animation} color="#fff" /> : null}
    </LoadingPass>
  );
}

async function advance(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms); });
}

it('counts one pass from the first visible frame, including time already spent loading', async () => {
  await act(async () => { renderer = create(<Switch token={Symbol()} />); });
  await advance(500);
  await resize(400, 400);
  const first = frames();
  expect(first).toHaveLength(1);
  await advance(125);
  await act(async () => renderer.update(<Switch token={null} />));
  await advance(274);
  expect(frames()).toEqual(first);
  await advance(1);
  expect(frames()).toEqual([]);
});

it('never waits for an unseen frame, a completed pass or a failure', async () => {
  await act(async () => { renderer = create(<Switch token={Symbol()} />); });
  await act(async () => renderer.update(<Switch token={null} />));
  expect(renderer.root.findAllByType(PaneLoading)).toHaveLength(0);
  await act(async () => renderer.update(<Switch token={Symbol()} />));
  await resize(400, 400);
  await advance(450);
  await act(async () => renderer.update(<Switch token={null} />));
  expect(frames()).toEqual([]);
  await act(async () => renderer.update(<Switch token={Symbol()} />));
  await resize(400, 400);
  await act(async () => renderer.update(<Switch token={null} interrupt />));
  expect(frames()).toEqual([]);
});

it('cannot remove a newer switch when the old timer expires', async () => {
  await act(async () => { renderer = create(<Switch token={Symbol()} />); });
  await resize(400, 400);
  await advance(200);
  await act(async () => renderer.update(<Switch token={null} />));
  await act(async () => renderer.update(<Switch token={Symbol()} />));
  await act(async () => renderer.update(<Switch token={null} />));
  await advance(200);
  expect(frames()).toHaveLength(1);
  await advance(200);
  expect(frames()).toEqual([]);
});

it('centres the same grid through every frame, including a change to the compact line', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  await act(async () => { renderer = create(<Panes visible />); });
  for (const [width, height] of [[401, 389], [135, 32], [300, 240]]) {
    await resize(width, height);
    const sizes = () => renderer.root.findAllByType(Text).map((text) => {
      const style = StyleSheet.flatten(text.props.style);
      return [style.width, style.height];
    });
    const first = sizes();
    expect(first).toHaveLength(2);
    expect(first[0][0]).toBeLessThanOrEqual(width);
    expect(first[0][1]).toBe(height < 195 ? 15 : 195);
    for (let tick = 0; tick < 10; tick++) {
      await advance(50);
      expect(sizes()).toEqual(first);
    }
  }
});
