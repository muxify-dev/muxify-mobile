import {
  DEFAULT_GRIP_ACTIONS, DEFAULT_GRIP_QUICK_TILES, fanItems, GRIP_ACTIONS, gripActionSlots, gripQuickTiles, NO_GRIP_ACTIONS,
  parseGripActions, parseGripQuickTiles, QUICK_TILE_CHOICES, quickTileItems,
} from './grip-actions';

describe('gripActionSlots', () => {
  it('is Go to, Compose and Quick actions until the user chooses', () => {
    expect(DEFAULT_GRIP_ACTIONS).toEqual(['go-to', 'compose', 'quick-actions']);
    expect(gripActionSlots(undefined)).toBe(DEFAULT_GRIP_ACTIONS);
  });

  it('keeps an empty slot empty', () => {
    expect(gripActionSlots(['keyboard', null, 'paste'])).toEqual(['keyboard', null, 'paste']);
  });

  it('refuses an action twice and an action this version does not know, and keeps their slots', () => {
    expect(gripActionSlots(['paste', 'paste', 'removed-action'])).toEqual(['paste', null, null]);
  });

  it('reads Host Screen, saved before the Host Screen went, as Home', () => {
    expect(gripActionSlots(['host-screen', 'go-to', 'home'])).toEqual(['home', 'go-to', null]);
    expect(gripQuickTiles(['paste', 'host-screen', null, null])).toEqual(['paste', 'home', null, null]);
  });

  it('reads at most three slots, and fills a short list with empty ones', () => {
    expect(gripActionSlots(['go-to', 'compose', 'options', 'keyboard'])).toEqual(['go-to', 'compose', 'options']);
    expect(gripActionSlots(['zoom-pane'])).toEqual(['zoom-pane', null, null]);
  });

  it('offers each action once with a title and a symbol', () => {
    expect(Object.keys(GRIP_ACTIONS)).toEqual([
      'go-to', 'compose', 'dictate', 'options', 'quick-actions', 'keyboard', 'title-sheet', 'home',
      'split-right', 'split-down', 'new-window', 'new-window-in', 'zoom-pane', 'paste', 'copy-pane', 'chat-view',
    ]);
  });
});

describe('gripQuickTiles', () => {
  it('is Zoom Pane and New Window above the two splits, the last split nearest the finger, until the user chooses', () => {
    expect(DEFAULT_GRIP_QUICK_TILES).toEqual(['zoom-pane', 'new-window', 'split-down', 'split-right']);
    expect(gripQuickTiles(undefined)).toBe(DEFAULT_GRIP_QUICK_TILES);
    expect(parseGripQuickTiles('paste')).toBeUndefined();
  });

  it('offers every Grip action but Quick actions', () => {
    expect(QUICK_TILE_CHOICES).not.toContain('quick-actions');
    expect(QUICK_TILE_CHOICES).toHaveLength(Object.keys(GRIP_ACTIONS).length - 1);
  });

  it('keeps an empty tile empty and leaves a repeated, unknown or Quick actions tile empty in place', () => {
    expect(gripQuickTiles(['paste', null, 'paste', 'quick-actions'])).toEqual(['paste', null, null, null]);
    expect(gripQuickTiles(['go-to', 'removed-action', 'compose', 'options'])).toEqual(['go-to', null, 'compose', 'options']);
  });

  it('reads four tiles, and fills a short list with empty ones', () => {
    expect(gripQuickTiles(['go-to', 'compose', 'options', 'keyboard', 'paste'])).toEqual(['go-to', 'compose', 'options', 'keyboard']);
    expect(gripQuickTiles(['zoom-pane'])).toEqual(['zoom-pane', null, null, null]);
  });
});

describe('quickTileItems', () => {
  it('keeps the four positions, and dims a tile the screen cannot run', () => {
    const items = quickTileItems(['paste', null, 'zoom-pane', 'go-to'], { ...NO_GRIP_ACTIONS, 'zoom-pane': () => {} });
    expect(items.map((item) => item && [item.id, item.dimmed])).toEqual([['paste', true], null, ['zoom-pane', false], ['go-to', true]]);
    expect(items[2]).toMatchObject({ title: 'Zoom Pane', symbol: 'arrow.up.left.and.arrow.down.right' });
  });
});

describe('parseGripActions', () => {
  it('leaves a setting that was never saved to the defaults', () => {
    expect(parseGripActions(undefined)).toBeUndefined();
    expect(parseGripActions('go-to')).toBeUndefined();
  });

  it('reads a saved list as the slots', () => {
    expect(parseGripActions(['options', 'options', null])).toEqual(['options', null, null]);
  });
});

describe('fanItems', () => {
  const none = NO_GRIP_ACTIONS;
  const run = () => {};

  it('puts Destinations first, then the three slots in order, so a slot keeps its place on every screen', () => {
    const items = fanItems(['options', null, 'go-to'], { ...none, options: run, 'go-to': run });
    expect(items.map((item) => item?.id ?? null)).toEqual(['destinations', 'options', null, 'go-to']);
  });

  it('never dims Destinations, and dims an action that the screen cannot run', () => {
    const items = fanItems(['compose', 'go-to', null], { ...none, 'go-to': run });
    expect(items.map((item) => item?.dimmed ?? null)).toEqual([false, true, false, null]);
  });

  it('dims Chat View where the screen cannot run it, and says Terminal View where the screen names it so', () => {
    const slots = ['chat-view', null, null] as const;
    expect(fanItems(slots, none)[1]).toMatchObject({ title: 'Chat View', symbol: 'bubble.left', dimmed: true });
    expect(fanItems(slots, { ...none, 'chat-view': run }, { 'chat-view': 'Terminal View' })[1])
      .toMatchObject({ title: 'Terminal View', dimmed: false });
  });

  it('gives an action the title a screen chose, and the catalog title otherwise', () => {
    const items = fanItems(['compose', 'go-to', null], none, { compose: 'Close composer' });
    expect(items.map((item) => item?.title ?? null)).toEqual(['Destinations', 'Close composer', 'Go to', null]);
  });

  it('draws Quick actions with its own title, dimmed only when the screen runs none of the tiles', () => {
    const slots = ['quick-actions', null, null] as const;
    expect(fanItems(slots, none)[1]).toMatchObject({ id: 'quick-actions', title: 'Quick actions', symbol: 'bolt', dimmed: true });
    expect(fanItems(slots, { ...none, 'zoom-pane': run })[1]).toMatchObject({ dimmed: false });
    expect(fanItems(slots, { ...none, paste: run }, {}, ['zoom-pane', null, null, null])[1]).toMatchObject({ dimmed: true });
  });
});
