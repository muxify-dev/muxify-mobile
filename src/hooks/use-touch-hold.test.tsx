import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { rowHold, SETTLE_MS, type HeldRow, type RowHold } from '@/domain/touch-hold';
import { createTestClock } from '@/lib/test-clock';

import { RowHoldProvider, useHeldRows } from './use-touch-hold';

jest.mock('@/diagnostics/device-log', () => ({ deviceLog: () => ({ record: () => {} }) }));
jest.mock('expo-router', () => ({ useFocusEffect: () => {} }));
jest.mock('@expo/ui/swift-ui/modifiers', () => ({ onScrollPhaseChange: () => ({}) }));

interface Row extends HeldRow { content: string }
const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id, height: 's', content: id }));
const refresh = (shown: Row, newest: Row): Row => ({ ...shown, content: newest.content });

function Slot({ name, list, holding, scope = 'board', inputs = [] }: { name: string; list: readonly Row[]; holding: boolean; scope?: string; inputs?: readonly unknown[] }) {
  const drawn = useHeldRows('h', list, { holding, scope, inputs, answeredWrites: 0 });
  return React.createElement('Slot', { name }, drawn.map((row) => row.id).join(' '));
}

describe('useHeldRows', () => {
  let renderer: ReactTestRenderer;
  let hold: RowHold<Row>;
  let clock: ReturnType<typeof createTestClock>;
  const drawn = (name: string) => renderer.root.findAll((node) => node.type === ('Slot' as never) && node.props.name === name).map((node) => node.props.children as string)[0];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    clock = createTestClock();
    hold = rowHold<Row>(clock, refresh);
    hold.order(['h']);
  });
  afterEach(() => act(() => renderer.unmount()));
  const show = (...slots: React.ReactElement[]) => act(() => {
    const tree = <RowHoldProvider value={hold}>{slots}</RowHoldProvider>;
    if (renderer === undefined || renderer.toJSON() === null) renderer = create(tree);
    else renderer.update(tree);
  });

  it('keeps the order that a finger holds when the other slot of a view switch takes over', () => {
    const board = rows('a', 'b');
    const reordered = rows('b', 'a');
    // The slot that is on show.
    show(<Slot key="one" name="one" list={board} holding />);
    act(() => hold.touching(true));
    show(<Slot key="one" name="one" list={reordered} holding />);
    expect(drawn('one')).toBe('a b');

    // The strip's second slot draws the same view, with rows of its own that are equal: both hold, then the first goes.
    show(<Slot key="one" name="one" list={reordered} holding />, <Slot key="two" name="two" list={rows('b', 'a')} holding />);
    expect(drawn('one')).toBe('a b');
    expect(drawn('two')).toBe('a b');
    show(<Slot key="two" name="two" list={rows('b', 'a')} holding />);
    expect(drawn('two')).toBe('a b');
    act(() => hold.touching(false));
    act(() => clock.advance(SETTLE_MS));
    expect(drawn('two')).toBe('b a');
  });

  it('draws a view that has just begun as it is, a finger or not', () => {
    show(<Slot key="one" name="one" list={rows('a', 'b')} holding />);
    act(() => hold.touching(true));
    show(<Slot key="one" name="one" list={rows('a', 'b')} holding={false} />, <Slot key="two" name="two" list={rows('b', 'a')} holding scope="sessions" />);
    expect(drawn('two')).toBe('b a');
  });

  it('reports when its rows or its inputs change, and not for a render with the same ones', () => {
    const report = jest.spyOn(hold, 'report');
    const list = rows('a', 'b');
    const inputs = [false];
    show(<Slot key="one" name="one" list={list} holding inputs={inputs} />);
    show(<Slot key="one" name="one" list={list} holding inputs={[false]} />);
    show(<Slot key="one" name="one" list={list} holding inputs={[false]} />);
    expect(report).toHaveBeenCalledTimes(1);
    show(<Slot key="one" name="one" list={list} holding inputs={[true]} />);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith('h', 'board', list, 'own');
  });
});
