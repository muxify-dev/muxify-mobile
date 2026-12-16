import { activeGroup, nextHighlight, type GroupRows } from './home-go-to';

/** The List Keys across Home's Go to groups: Dev Host with 2 rows, Empty with none, Second Host with 3. */
const order = ['dev', 'empty', 'second'];
const groups = (onShow: Partial<Record<string, number>> = {}) => new Map<string, GroupRows>([
  ['dev', { total: 2, onShow: onShow.dev ?? 0 }],
  ['empty', { total: 0, onShow: 0 }],
  ['second', { total: 3, onShow: onShow.second ?? 0 }],
]);

describe('activeGroup', () => {
  it('is the first group with rows until the keys move', () => {
    expect(activeGroup(order, groups(), null)).toBe('dev');
    expect(activeGroup(order, groups(), 'second')).toBe('second');
  });

  it('leaves a chosen group that has no rows now', () => {
    expect(activeGroup(order, groups(), 'empty')).toBe('dev');
  });

  it('is the first group while no group has rows, so Return waits for its answer', () => {
    const none = new Map<string, GroupRows>([['dev', { total: 0, onShow: 0 }], ['second', { total: 0, onShow: 0 }]]);
    expect(activeGroup(order, none, null)).toBe('dev');
    expect(activeGroup(order, new Map(), null)).toBeNull();
  });
});

describe('nextHighlight', () => {
  it('moves inside a group', () => {
    expect(nextHighlight(order, groups(), 'dev', 1)).toEqual({ hostId: 'dev', row: 1 });
    expect(nextHighlight(order, groups({ second: 2 }), 'second', -1)).toEqual({ hostId: 'second', row: 1 });
  });

  it('goes from the last row to the first row of the next group with rows, past a group with none', () => {
    expect(nextHighlight(order, groups({ dev: 1 }), 'dev', 1)).toEqual({ hostId: 'second', row: 0 });
  });

  it('goes from the first row to the last row of the group before', () => {
    expect(nextHighlight(order, groups(), 'second', -1)).toEqual({ hostId: 'dev', row: 1 });
  });

  it('stays at either end of the whole list', () => {
    expect(nextHighlight(order, groups(), 'dev', -1)).toEqual({ hostId: 'dev', row: 0 });
    expect(nextHighlight(order, groups({ second: 2 }), 'second', 1)).toEqual({ hostId: 'second', row: 2 });
  });
});
