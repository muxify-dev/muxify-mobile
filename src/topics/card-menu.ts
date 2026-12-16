import { CARD_SESSION_ACTIONS, sessionActionGroups, type SessionAction, type SessionOnHost } from './session-action';
import { benchAction, menuReadAction, pinAction, type CardAction, type MenuCard } from './topic-action';
import type { Wake } from './wake-topic';

/** One item of a card's menu. */
export type CardMenuItem =
  | { kind: 'wake'; wake: Wake }
  | { kind: 'action'; action: CardAction }
  | { kind: 'edit-topic' }
  | { kind: 'add-session' }
  | { kind: 'new-window-in' }
  | { kind: 'session'; action: SessionAction }
  | { kind: 'bench-line' }
  | { kind: 'move' }
  | { kind: 'close'; close: 'settle' | 'forget' };

/**
 * Where the Topic's menu opens: the long press on its card on the Host
 * Screen, or the top of ⋯ Options on the Terminal Screen, which holds the
 * Topic of the Attach.
 */
export type MenuPlace = 'card' | 'options';

/** What a screen lets the menu offer: an item whose handler the screen does not pass is left out. */
export interface MenuHandlers {
  wake: boolean;
  actions: boolean;
  editTopic: boolean;
  addSession: boolean;
  /** New Window in…, which a Host that declares `topic-windows` offers in place of Add a Session…. */
  newWindowIn: boolean;
  benchLine: boolean;
  move: boolean;
  settle: boolean;
  forget: boolean;
}

export interface CardMenuInput {
  card: MenuCard;
  place: MenuPlace;
  dormant: boolean;
  /** Whether Move Bench Line Here changes something, from the newest snapshot. */
  movesBenchLine: boolean;
  /** The Session Actions of a live Board Session's card, none for any other. */
  sessionActions: SessionAction[];
  handlers: MenuHandlers;
}

/**
 * The sections of a Topic's or a Board Session's menu (ADR 0070). A section
 * with no item is left out, and the items that end something come last.
 *
 * On the card: wake, place (Bench, Move…, Move Bench Line Here, Pin), Mark,
 * edit, close. In ⋯: Mark, edit, place, close, with only the items that work
 * without the Board in view, so no Move… and no Move Bench Line Here, and no
 * Forget…, which stays on the card. New Window in… is the Topic's add item on
 * the card; in ⋯ it is in the Window submenu, so ⋯ has no add item on such a
 * Host. Edit Topic… and the add item are on every Topic and on no Board
 * Session, and Settle… and Forget… are on a Topic alone, as the Mac says.
 */
export function cardMenu({ card, place, dormant, movesBenchLine, sessionActions, handlers }: CardMenuInput): CardMenuItem[][] {
  const topic = card.kind === 'topic';
  const onCard = place === 'card';
  const wake: CardMenuItem[] = dormant && handlers.wake
    ? [{ kind: 'wake', wake: 'reopen' }, { kind: 'wake', wake: 'start-fresh' }]
    : [];
  const placing: CardMenuItem[] = [];
  const bench = benchAction(card);
  if (handlers.actions && bench !== null) placing.push({ kind: 'action', action: bench });
  if (onCard && handlers.move) placing.push({ kind: 'move' });
  if (onCard && handlers.benchLine && movesBenchLine) placing.push({ kind: 'bench-line' });
  if (handlers.actions) placing.push({ kind: 'action', action: pinAction(card) });
  const read: CardMenuItem[] = [];
  const mark = menuReadAction(card);
  if (handlers.actions && mark !== null) read.push({ kind: 'action', action: mark });
  const edit: CardMenuItem[] = [];
  if (topic && handlers.editTopic) edit.push({ kind: 'edit-topic' });
  if (topic && handlers.newWindowIn) {
    if (onCard) edit.push({ kind: 'new-window-in' });
  } else if (topic && handlers.addSession) {
    edit.push({ kind: 'add-session' });
  }
  for (const action of sessionActions) if (action !== 'kill-session') edit.push({ kind: 'session', action });
  const close: CardMenuItem[] = [];
  if (topic && handlers.settle) close.push({ kind: 'close', close: 'settle' });
  if (topic && onCard && handlers.forget) close.push({ kind: 'close', close: 'forget' });
  if (sessionActions.includes('kill-session')) close.push({ kind: 'session', action: 'kill-session' });
  const sections = onCard ? [wake, placing, read, edit, close] : [read, edit, placing, close];
  return sections.filter((section) => section.length > 0);
}

/**
 * The attached Session's menu at the top of ⋯ Options, for an Attach with no
 * Topic: the Session takes the Topic's place (ADR 0076). A Board Session has
 * the menu of its card in ⋯, as the Topic has: Mark, Rename Session… and Move
 * to Topic…, Bench and Pin, and Kill Session… last. A Session with no card has
 * its Session Actions: Rename Session… and Move to Topic…, Unbench, and Kill
 * Session… last.
 */
export function sessionOptionsMenu(session: SessionOnHost, card: MenuCard | null): CardMenuItem[][] {
  if (card === null) return sessionActionGroups(session).map((group) => group.map((action) => ({ kind: 'session', action })));
  return cardMenu({
    card,
    place: 'options',
    dormant: false,
    movesBenchLine: false,
    sessionActions: [...CARD_SESSION_ACTIONS],
    handlers: {
      wake: false, actions: true, editTopic: false, addSession: false, newWindowIn: false,
      benchLine: false, move: false, settle: false, forget: false,
    },
  });
}

/** Whether a section of the menu ends something, so ⋯ puts it after the Pane's items. */
export function endsSomething(section: CardMenuItem[]): boolean {
  return section.some((entry) => entry.kind === 'close' || (entry.kind === 'session' && entry.action === 'kill-session'));
}
