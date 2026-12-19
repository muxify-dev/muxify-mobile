import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { rowHold, SETTLE_MS, type HeldRow, type RowHold } from '@/domain/touch-hold';
import { viewportProbe } from '@/domain/viewport-probe';
import { createTestClock } from '@/lib/test-clock';

import { RowHoldProvider, useHeldList, useHeldRows, type HostCounts } from './use-touch-hold';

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

describe('useHeldList over two Hosts', () => {
  type Units = ReadonlyMap<string, readonly string[]>;
  const build = (units: Units): Row[] => rows(...[...units.values()].flat());
  const units = (a: readonly string[], b: readonly string[]): Units => new Map([['a', a], ['b', b]]);

  function List({ listed, counts }: { listed: Units; counts: readonly HostCounts[] }) {
    const drawn = useHeldList('board', listed, build, { holding: true, scope: 'board', newest: build(listed), inputs: [], counts });
    return React.createElement('Slot', { name: 'list' }, drawn.map((row) => row.id).join(' '));
  }

  it('shows at once the Listing that follows a Session Action answered on Host a, while the reorder of Host b waits', () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const clock = createTestClock();
    const viewport = viewportProbe(clock);
    viewport.container({ y: 0, height: 1000 });
    viewport.subscribe(() => {
      if (viewport.probing()) for (const id of ['a1', 'a2', 'b1', 'b2']) viewport.frame(id, { y: 0, height: 10 });
    });
    const hold = rowHold<Row>(clock, refresh, () => {}, { describe: (row) => ({ host: row.id[0]!, line: false }), viewport });
    hold.order(['board']);
    const counts = (writes: number): HostCounts[] => [{ hostId: 'a', writes, refreshes: 0 }, { hostId: 'b', writes: 0, refreshes: 0 }];
    const drawn = () => hold.view('board', 'board', []).map((row) => row.id).join(' ');
    let renderer!: ReactTestRenderer;
    act(() => { renderer = create(<RowHoldProvider value={hold}><List listed={units(['a1', 'a2'], ['b1', 'b2'])} counts={counts(0)} /></RowHoldProvider>); });
    const update = (listed: Units, writes: number) => {
      act(() => renderer.update(<RowHoldProvider value={hold}><List listed={listed} counts={counts(writes)} /></RowHoldProvider>));
      act(() => clock.advance(SETTLE_MS + 100));
    };

    update(units(['a1', 'a2'], ['b2', 'b1']), 0);
    expect(hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    update(units(['a2', 'a1'], ['b2', 'b1']), 1);
    expect(drawn()).toBe('a2 a1 b1 b2');
    expect(hold.waiting()).toEqual({ hosts: ['b'], count: 1 });
    act(() => renderer.unmount());
  });
});
