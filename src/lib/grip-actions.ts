import type { SFSymbol } from 'expo-symbols';

/** How a Grip action is named and drawn in the Fan and in Settings. */
interface GripActionLook {
  title: string;
  symbol: SFSymbol;
}

/** The Fan's straight-up slot, which is not a choice: it always opens the Edge Drawer. */
export const DESTINATIONS_ACTION = { title: 'Destinations', symbol: 'sidebar.right' } as const satisfies GripActionLook;

/**
 * The Grip actions Settings offers for the three slots beside Destinations,
 * in the order Settings lists them. Each is something the app does already.
 */
export const GRIP_ACTIONS = {
  'go-to': { title: 'Go to', symbol: 'magnifyingglass' },
  compose: { title: 'Compose', symbol: 'square.and.pencil' },
  dictate: { title: 'Dictate', symbol: 'mic' },
  options: { title: 'Options', symbol: 'ellipsis' },
  'quick-actions': { title: 'Quick actions', symbol: 'bolt' },
  keyboard: { title: 'Keyboard', symbol: 'keyboard' },
  'title-sheet': { title: 'Title Sheet', symbol: 'list.bullet.rectangle' },
  home: { title: 'Home', symbol: 'house' },
  'split-right': { title: 'Split right', symbol: 'rectangle.split.2x1' },
  'split-down': { title: 'Split down', symbol: 'rectangle.split.1x2' },
  'new-window': { title: 'New Window', symbol: 'plus.rectangle' },
  'new-window-in': { title: 'New Window in…', symbol: 'plus.rectangle.on.folder' },
  'zoom-pane': { title: 'Zoom Pane', symbol: 'arrow.up.left.and.arrow.down.right' },
  paste: { title: 'Paste', symbol: 'doc.on.clipboard' },
  'copy-pane': { title: 'Copy Pane text', symbol: 'doc.on.doc' },
  'chat-view': { title: 'Chat View', symbol: 'bubble.left' },
} as const satisfies Record<string, GripActionLook>;

export type GripActionId = keyof typeof GRIP_ACTIONS;
export const GRIP_ACTION_IDS = Object.keys(GRIP_ACTIONS) as GripActionId[];

/**
 * Quick actions opens the grid of Quick action tiles, so a screen has nothing
 * to run for it. Every other Grip action is something a screen runs.
 */
export type RunnableGripAction = Exclude<GripActionId, 'quick-actions'>;
/** The Grip actions that Settings offers for the four tiles: all but Quick actions, which would open a grid from a grid. */
export const QUICK_TILE_CHOICES = GRIP_ACTION_IDS.filter((id): id is RunnableGripAction => id !== 'quick-actions');

/**
 * What a screen can run for each Grip action, or undefined for one it cannot:
 * the Fan draws that slot dimmed, and a lift on it runs nothing. Every action
 * has an entry, so the slots never move between screens.
 */
export type GripActionRuns = Readonly<Record<RunnableGripAction, (() => void) | undefined>>;

/** A screen that can run no Grip action: every slot is dimmed. A screen starts from it and adds what it runs. */
export const NO_GRIP_ACTIONS: GripActionRuns = Object.fromEntries(QUICK_TILE_CHOICES.map((id) => [id, undefined])) as GripActionRuns;

/** Titles that a screen gives an action in place of the catalog's, as Compose says "Close composer" while the Composer is open. */
export type GripActionTitles = Partial<Record<RunnableGripAction, string>>;

type Slot = GripActionId | null;
/** The Fan's three slots beside Destinations, at 11, 10 and 9 o'clock. An empty slot stays empty. */
export type GripActionSlots = readonly [Slot, Slot, Slot];

type TileSlot = RunnableGripAction | null;
/** The four tiles of the Quick actions grid, row by row from the top left. An empty tile stays empty. */
export type GripQuickTiles = readonly [TileSlot, TileSlot, TileSlot, TileSlot];

export const DEFAULT_GRIP_ACTIONS: GripActionSlots = ['go-to', 'compose', 'quick-actions'];
export const DEFAULT_GRIP_QUICK_TILES: GripQuickTiles = ['zoom-pane', 'new-window', 'split-down', 'split-right'];

/** The ids that a saved value can still have, by the id that took their place: Host Screen became Home when the Host Screen went. */
const RENAMED: Readonly<Record<string, GripActionId>> = { 'host-screen': 'home' };

/** The action `raw[index]` names if `choices` has it and no earlier slot holds it, else null. */
function chosen<T extends GripActionId>(saved: readonly unknown[], index: number, choices: readonly T[]): T | null {
  const raw = saved.map((value) => (typeof value === 'string' ? RENAMED[value] ?? value : value));
  const action = choices.find((id) => id === raw[index]);
  return action && raw.indexOf(action) === index ? action : null;
}

/** The slots a saved value names: an action this version does not know, or one that is already in an earlier slot, leaves its slot empty. */
export function gripActionSlots(raw: unknown): GripActionSlots {
  if (!Array.isArray(raw)) return DEFAULT_GRIP_ACTIONS;
  return [chosen(raw, 0, GRIP_ACTION_IDS), chosen(raw, 1, GRIP_ACTION_IDS), chosen(raw, 2, GRIP_ACTION_IDS)];
}

export function parseGripActions(raw: unknown): GripActionSlots | undefined {
  return Array.isArray(raw) ? gripActionSlots(raw) : undefined;
}

/** The tiles a saved value names, read as `gripActionSlots` reads the Fan's slots. Quick actions is not a tile. */
export function gripQuickTiles(raw: unknown): GripQuickTiles {
  if (!Array.isArray(raw)) return DEFAULT_GRIP_QUICK_TILES;
  return [chosen(raw, 0, QUICK_TILE_CHOICES), chosen(raw, 1, QUICK_TILE_CHOICES), chosen(raw, 2, QUICK_TILE_CHOICES), chosen(raw, 3, QUICK_TILE_CHOICES)];
}

export function parseGripQuickTiles(raw: unknown): GripQuickTiles | undefined {
  return Array.isArray(raw) ? gripQuickTiles(raw) : undefined;
}

/** One tile of the Quick actions grid as it is drawn. A dimmed tile is one that the screen cannot run. */
export interface QuickTileItem {
  id: RunnableGripAction;
  title: string;
  symbol: SFSymbol;
  dimmed: boolean;
}

/** The four tiles in grid order, with the titles a screen gave. An empty tile is null. */
export function quickTileItems(tiles: GripQuickTiles, runs: GripActionRuns, titles: GripActionTitles = {}): readonly (QuickTileItem | null)[] {
  return tiles.map((id): QuickTileItem | null => id === null ? null : {
    id, title: titles[id] ?? GRIP_ACTIONS[id].title, symbol: GRIP_ACTIONS[id].symbol, dimmed: runs[id] === undefined,
  });
}

/** One slot of the Fan as it is drawn. A dimmed slot is one that the screen cannot run. */
export interface FanItem {
  id: 'destinations' | GripActionId;
  title: string;
  symbol: SFSymbol;
  dimmed: boolean;
}

/**
 * The Fan's four slots, from Destinations at 12 o'clock round to 9 o'clock,
 * which the slot numbers of navigation/grip.ts index. An empty slot is null.
 * Destinations is always there and never dimmed: the Edge Drawer runs on
 * both screens. A Quick actions slot is dimmed when the screen can run none
 * of the tiles, since its grid would have nothing to offer.
 */
export function fanItems(
  slots: GripActionSlots,
  runs: GripActionRuns,
  titles: GripActionTitles = {},
  tiles: GripQuickTiles = DEFAULT_GRIP_QUICK_TILES,
): readonly (FanItem | null)[] {
  const gridRuns = tiles.some((id) => id !== null && runs[id] !== undefined);
  return [
    { id: 'destinations', ...DESTINATIONS_ACTION, dimmed: false },
    ...slots.map((id): FanItem | null => {
      if (id === null) return null;
      if (id === 'quick-actions') return { id, ...GRIP_ACTIONS[id], dimmed: !gridRuns };
      return { id, title: titles[id] ?? GRIP_ACTIONS[id].title, symbol: GRIP_ACTIONS[id].symbol, dimmed: runs[id] === undefined };
    }),
  ];
}
