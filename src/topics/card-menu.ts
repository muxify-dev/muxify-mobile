import type { BenchLineOffer } from './bench-line';
import type { SessionAction } from './session-action';
import { boardActions, menuReadAction, STEP_ACTIONS, type CardAction, type MenuCard } from './topic-action';
import type { Wake } from './wake-topic';

/** One item of a card's long-press menu. */
export type CardMenuItem =
  | { kind: 'wake'; wake: Wake }
  | { kind: 'action'; action: CardAction }
  | { kind: 'edit-topic' }
  | { kind: 'add-session' }
  | { kind: 'session'; action: SessionAction }
  | { kind: 'bench-line'; offer: BenchLineOffer }
  | { kind: 'move' }
  | { kind: 'close'; close: 'settle' | 'forget' };

/** A submenu with the items that move the card, which the Board section ends with. */
export interface MoveSubmenu {
  kind: 'move-menu';
  items: CardMenuItem[];
}

export type CardMenuEntry = CardMenuItem | MoveSubmenu;

/** What a screen lets the menu offer: an item whose handler the screen does not pass is left out. */
export interface MenuHandlers {
  wake: boolean;
  actions: boolean;
  editTopic: boolean;
  addSession: boolean;
  benchLine: boolean;
  move: boolean;
  settle: boolean;
  forget: boolean;
}

export interface CardMenuInput {
  card: MenuCard;
  dormant: boolean;
  /** The moves of the Bench line that change something, from the newest snapshot. */
  benchLineOffers: BenchLineOffer[];
  /** The Session Actions of a live Board Session's card, none for any other. */
  sessionActions: SessionAction[];
  handlers: MenuHandlers;
}

/**
 * The sections of a card's long-press menu, in the Mac's groups: wake, read,
 * edit, place on the Board, close. A section with no item is left out. The
 * moves share one submenu at the end of the Board section, and the items that
 * end something come last, as iOS puts them. The Mac's rules decide the
 * kinds: Edit Topic… and Add a Session… are on every Topic card and on no
 * Board Session card, and Settle… and Forget… are on a Topic card alone.
 */
export function cardMenu({ card, dormant, benchLineOffers, sessionActions, handlers }: CardMenuInput): CardMenuEntry[][] {
  const topic = card.kind === 'topic';
  const wake: CardMenuEntry[] = dormant && handlers.wake
    ? [{ kind: 'wake', wake: 'reopen' }, { kind: 'wake', wake: 'start-fresh' }]
    : [];
  const read: CardMenuEntry[] = [];
  const mark = menuReadAction(card);
  if (handlers.actions && mark !== null) read.push({ kind: 'action', action: mark });
  const edit: CardMenuEntry[] = [];
  if (topic && handlers.editTopic) edit.push({ kind: 'edit-topic' });
  if (topic && handlers.addSession) edit.push({ kind: 'add-session' });
  for (const action of sessionActions) if (action !== 'kill-session') edit.push({ kind: 'session', action });
  const board: CardMenuEntry[] = handlers.actions ? boardActions(card).map((action) => ({ kind: 'action', action })) : [];
  const moves: CardMenuItem[] = [];
  if (handlers.actions) for (const action of STEP_ACTIONS) moves.push({ kind: 'action', action });
  if (handlers.benchLine) for (const offer of benchLineOffers) moves.push({ kind: 'bench-line', offer });
  if (handlers.move) moves.push({ kind: 'move' });
  if (moves.length > 0) board.push({ kind: 'move-menu', items: moves });
  const close: CardMenuEntry[] = [];
  if (topic && handlers.settle) close.push({ kind: 'close', close: 'settle' });
  if (topic && handlers.forget) close.push({ kind: 'close', close: 'forget' });
  if (sessionActions.includes('kill-session')) close.push({ kind: 'session', action: 'kill-session' });
  return [wake, read, edit, board, close].filter((section) => section.length > 0);
}
