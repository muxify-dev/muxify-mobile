import type { BenchLineOffer } from './bench-line';
import type { Mark } from './environment';
import { cardMenu, type CardMenuEntry, type MenuHandlers } from './card-menu';
import { sessionActions } from './session-action';
import type { BoardCard } from './board-card';
import type { CardSection } from './topic-action';

const ALL: MenuHandlers = { wake: true, actions: true, editTopic: true, addSession: true, benchLine: true, move: true, settle: true, forget: true };
const LINE: BenchLineOffer[] = [
  { side: 'above', move: { kind: 'top' } },
  { side: 'below', move: { kind: 'after', card: { kind: 'topic', id: 't1' as never } } },
];

/** The menu as the user reads it: sections of item names, the Move submenu as "Move ›" with its items inside. */
function read(entry: CardMenuEntry): string {
  switch (entry.kind) {
    case 'wake':
      return entry.wake === 'reopen' ? 'Reopen' : 'Start Fresh';
    case 'action':
      return entry.action;
    case 'edit-topic':
      return 'Edit Topic…';
    case 'add-session':
      return 'Add a Session…';
    case 'session':
      return entry.action;
    case 'bench-line':
      return `line-${entry.offer.side}`;
    case 'move':
      return 'Move…';
    case 'close':
      return entry.close === 'settle' ? 'Settle…' : 'Forget…';
    case 'move-menu':
      return `Move › ${entry.items.map(read).join(', ')}`;
  }
}

const topic = (section: CardSection, mark: Mark | null = null, dormant = false, handlers = ALL, offers = LINE) =>
  cardMenu({ card: { kind: 'topic', section, mark }, dormant, benchLineOffers: offers, sessionActions: [], handlers }).map((s) => s.map(read));

const board = (kind: BoardCard['kind'], section: CardSection, mark: Mark | null = null, dormant = false) =>
  cardMenu({
    card: { kind, section, mark },
    dormant,
    benchLineOffers: LINE,
    sessionActions: kind === 'live-session' ? sessionActions({ id: 's1' as never, inTopic: false }) : [],
    handlers: ALL,
  }).map((s) => s.map(read));

const MOVES = 'Move › move-up, move-down, line-above, line-below, Move…';

describe('the menu of a live Topic card', () => {
  it('has the Mac\'s sections, the moves in one submenu, and Settle… and Forget… last', () => {
    expect(topic('unbenched')).toEqual([
      ['mark-unread'],
      ['Edit Topic…', 'Add a Session…'],
      ['pin', 'bench', MOVES],
      ['Settle…', 'Forget…'],
    ]);
  });

  it('has Unpin and no Bench on a Pinned card, and Unbench on a Benched one', () => {
    expect(topic('pinned')[2]).toEqual(['unpin', MOVES]);
    expect(topic('bench')[2]).toEqual(['pin', 'unbench', MOVES]);
  });

  it('leaves out a move of the Bench line that changes nothing', () => {
    expect(topic('unbenched', null, false, ALL, [LINE[0]!])[2]).toEqual(['pin', 'bench', 'Move › move-up, move-down, line-above, Move…']);
  });
});

describe('the Mark item of a Topic card', () => {
  it.each<Mark | null>([null, 'working', 'blocked'])('is Mark as Unread on a card with mark %s', (mark) => {
    expect(topic('unbenched', mark)[0]).toEqual(['mark-unread']);
  });

  it.each<Mark>(['unread', 'done', 'failed'])('is Mark as Read on a card with mark %s', (mark) => {
    expect(topic('unbenched', mark)[0]).toEqual(['mark-read']);
  });
});

describe('the menu of a Dormant Topic card', () => {
  it('starts with the wake items and keeps Edit Topic… and Add a Session…', () => {
    expect(topic('unbenched', null, true)).toEqual([
      ['Reopen', 'Start Fresh'],
      ['mark-unread'],
      ['Edit Topic…', 'Add a Session…'],
      ['pin', 'bench', MOVES],
      ['Settle…', 'Forget…'],
    ]);
  });
});

describe('the menu of a Board Session card', () => {
  it('has the Session Actions of a live one, with Kill Session… last, and no Topic items', () => {
    expect(board('live-session', 'unbenched', 'working')).toEqual([
      ['mark-unread'],
      ['rename-session', 'move-to-topic'],
      ['pin', 'bench', MOVES],
      ['kill-session'],
    ]);
  });

  it('has the wake items, Pin, Bench and the moves on a Dormant one, and nothing to read, edit or close', () => {
    expect(board('dormant-session', 'unbenched', null, true)).toEqual([
      ['Reopen', 'Start Fresh'],
      ['pin', 'bench', MOVES],
    ]);
  });
});

describe('a screen that passes no handler', () => {
  it('leaves each item out, and a card with none has no menu', () => {
    const none: MenuHandlers = { wake: false, actions: false, editTopic: false, addSession: false, benchLine: false, move: false, settle: false, forget: false };
    expect(topic('unbenched', null, true, none)).toEqual([]);
    expect(topic('unbenched', null, false, { ...none, editTopic: true })).toEqual([['Edit Topic…']]);
  });
});
