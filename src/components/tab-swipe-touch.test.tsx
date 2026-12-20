import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TabSwipe } from '@/components/tab-swipe';
import { SETTLE_MS, type HeldRow } from '@/domain/touch-hold';
import { RowHoldProvider, useHeldRows, useListTouch, useRowHold } from '@/hooks/use-touch-hold';

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('expo-router', () => ({ useFocusEffect: () => {} }));
jest.mock('@expo/ui/swift-ui/modifiers', () => ({ onScrollPhaseChange: () => ({}), useScrollGeometryChange: () => null }));
jest.mock('expo-libghostty', () => ({ swipeTick: () => {} }));
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireNativeView: () => (props: { children?: unknown }) => require('react').createElement('NativeTabSwipe', props, props.children),
}));
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View: (props: object) => React.createElement(View, props) },
    Easing: { out: () => () => 0, cubic: () => 0 },
    useSharedValue: (value: number) => ({ value, get: () => value, set: () => {} }),
    useAnimatedStyle: () => ({}),
    withSpring: (value: number) => value,
    withTiming: (value: number) => value,
  };
});

/**
 * The tab swipe moves the tab that Home draws while the user's finger is on the
 * list: the touch must reach the end of its touch on the view that saw its
 * start, and the order that the finger holds must stay across the switch
 * (ADR 0081).
 */

interface Row extends HeldRow { content: string }
const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id, height: 's', content: id }));
const refresh = (shown: Row, newest: Row): Row => ({ ...shown, content: newest.content });
const sessionsRows = rows('x', 'y');
const sessionsReordered = rows('y', 'x');

/** How the test reaches the Harness's state. */
const control: { setSessions: (next: Row[]) => void } = { setSessions: () => {} };

function Slot({ tab, shown, sessions }: { tab: string; shown: string; sessions: Row[] }) {
  const list = tab === 'sessions' ? sessions : BOARD;
  const drawn = useHeldRows('h', list, { holding: tab === shown, scope: tab, inputs: [], answeredWrites: 0 });
  return React.createElement('Slot', { tab }, drawn.map((row) => row.id).join(' '));
}
const BOARD = rows('a', 'b');

function Harness() {
  const touch = useListTouch();
  const hold = useRowHold(refresh, () => ({ host: null, line: false }), ['h'], touch.touching);
  const [tab, setTab] = useState('board');
  const [sessions, setSessions] = useState(sessionsRows);
  useEffect(() => { control.setSessions = setSessions; }, []);
  return (
    <RowHoldProvider value={hold}>
      <View testID="list" {...touch.handlers}>
        <TabSwipe tabs={['board', 'sessions']} tab={tab} enabled onSwitch={setTab} header={() => null} headerTop={0} renderTab={(each) => <Slot tab={each} shown={tab} sessions={sessions} />} />
      </View>
    </RowHoldProvider>
  );
}

describe('the tab swipe on Home', () => {
  let renderer: ReactTestRenderer;
  const list = () => renderer.root.findByProps({ testID: 'list' });
  const slots = () => renderer.root.findAll((node) => node.type === ('Slot' as never)).map((node) => `${node.props.tab}:${node.props.children}`);
  const swipe = (phase: string, translation: number, velocity = 0) => {
    const native = renderer.root.findByType('NativeTabSwipe' as never);
    act(() => { native.props.onTabSwipe({ nativeEvent: { phase, translation, velocity } }); });
  };
  const touches = (count: number) => act(() => { list().props.onTouchStart({ nativeEvent: { touches: Array.from({ length: count }) } }); });

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
  });
  afterEach(() => {
    act(() => renderer.unmount());
    jest.useRealTimers();
  });

  it('keeps the touch from its start before the swipe to its end after it, and holds the order of the new view across the switch', () => {
    act(() => { renderer = create(<Harness />); });
    // The swipe needs a width: the window's layout.
    act(() => { renderer.root.findAll((node) => typeof node.props.onLayout === 'function')[0]!.props.onLayout({ nativeEvent: { layout: { width: 400 } } }); });
    const before = list();
    touches(1);

    swipe('began', -20);
    swipe('changed', -250);
    swipe('ended', -320, -900);
    act(() => { jest.advanceTimersByTime(400); });
    expect(slots()).toEqual(['sessions:x y']);

    // A Host's push reorders the new view under the finger that is still down: it waits.
    act(() => { control.setSessions(sessionsReordered); });
    act(() => { jest.advanceTimersByTime(3000); });
    expect(slots()).toEqual(['sessions:x y']);

    // The end of the touch reaches the view that saw its start, and the order shows.
    expect(list()).toBe(before);
    act(() => { list().props.onTouchEnd({ nativeEvent: { touches: [] } }); });
    act(() => { jest.advanceTimersByTime(SETTLE_MS); });
    expect(slots()).toEqual(['sessions:y x']);
  });
});
