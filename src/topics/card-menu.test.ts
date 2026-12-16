import type { Mark, SessionId } from './environment';
import { cardMenu, endsSomething, sessionOptionsMenu, type CardMenuItem, type MenuHandlers, type MenuPlace } from './card-menu';
import { CARD_SESSION_ACTIONS, type SessionPlace } from './session-action';
import type { BoardCard } from './board-card';
import type { CardSection } from './topic-action';

const ALL: MenuHandlers = {
  wake: true, actions: true, editTopic: true, addSession: true, newWindowIn: false, benchLine: true, move: true, settle: true, forget: true,
};

/** The menu as the user reads it: sections of item names. */
function read(item: CardMenuItem): string {
  switch (item.kind) {
    case 'wake':
      return item.wake === 'reopen' ? 'Reopen' : 'Start Fresh';
    case 'action':
      return item.action;
    case 'edit-topic':
      return 'Edit Topic…';
    case 'add-session':
      return 'Add a Session…';
    case 'new-window-in':
      return 'New Window in…';
    case 'session':
      return item.action;
    case 'bench-line':
      return 'Move Bench Line Here';
    case 'move':
      return 'Move…';
    case 'close':
      return item.close === 'settle' ? 'Settle…' : 'Forget…';
  }
}

const topic = (
  section: CardSection,
  { mark = null, dormant = false, handlers = ALL, line = true, place = 'card' }:
    { mark?: Mark | null; dormant?: boolean; handlers?: MenuHandlers; line?: boolean; place?: MenuPlace } = {},
) =>
  cardMenu({ card: { kind: 'topic', section, mark }, place, dormant, movesBenchLine: line, sessionActions: [], handlers }).map((s) => s.map(read));

const board = (kind: BoardCard['kind'], section: CardSection, mark: Mark | null = null, dormant = false) =>
  cardMenu({
    card: { kind, section, mark },
    place: 'card',
    dormant,
    movesBenchLine: true,
    sessionActions: kind === 'live-session' ? [...CARD_SESSION_ACTIONS] : [],
    handlers: ALL,
  }).map((s) => s.map(read));

describe('the menu of a live Topic card', () => {
  it('starts with the place section, then Mark, edit, and Settle… and Forget… last', () => {
    expect(topic('unbenched')).toEqual([
      ['bench', 'Move…', 'Move Bench Line Here', 'pin'],
      ['mark-unread'],
      ['Edit Topic…', 'Add a Session…'],
      ['Settle…', 'Forget…'],
    ]);
  });

  it('has Unpin and no Bench on a Pinned card, and Unbench on a Benched one', () => {
    expect(topic('pinned', { line: false })[0]).toEqual(['Move…', 'unpin']);
    expect(topic('bench')[0]).toEqual(['unbench', 'Move…', 'Move Bench Line Here', 'pin']);
  });

  it('leaves out Move Bench Line Here where it changes nothing', () => {
    expect(topic('unbenched', { line: false })[0]).toEqual(['bench', 'Move…', 'pin']);
  });

  it('offers New Window in… in place of Add a Session… on a Host that declares topic-windows', () => {
    expect(topic('unbenched', { handlers: { ...ALL, newWindowIn: true } })[2]).toEqual(['Edit Topic…', 'New Window in…']);
  });
});

describe('the Topic menu at the top of ⋯ Options', () => {
  it('has Mark, edit, Bench and Pin, and Settle… last, with nothing that needs the Board in view and no Forget…', () => {
    expect(topic('unbenched', { place: 'options' })).toEqual([
      ['mark-unread'],
      ['Edit Topic…', 'Add a Session…'],
      ['bench', 'pin'],
      ['Settle…'],
    ]);
  });

  it('has no add item on a Host that declares topic-windows, whose New Window in… is in the Window submenu', () => {
    expect(topic('bench', { place: 'options', handlers: { ...ALL, newWindowIn: true } })).toEqual([
      ['mark-unread'],
      ['Edit Topic…'],
      ['unbench', 'pin'],
      ['Settle…'],
    ]);
  });
});

describe('the Session menu at the top of ⋯ Options, for an Attach with no Topic', () => {
  const options = (place: SessionPlace, mark: Mark | null = null) => {
    const card = place === 'pinned' || place === 'unbenched' ? { kind: 'live-session' as const, section: place, mark } : null;
    return sessionOptionsMenu({ id: '$1' as SessionId, place }, card).map((s) => s.map(read));
  };

  it('has the Board Session card\'s items that work without the Board in view, and Kill Session… last', () => {
    expect(options('unbenched', 'done')).toEqual([
      ['mark-read'],
      ['rename-session', 'move-to-topic'],
      ['bench', 'pin'],
      ['kill-session'],
    ]);
  });

  it('has Unpin and no Bench on a Pinned Board Session', () => {
    expect(options('pinned')).toEqual([
      ['mark-unread'],
      ['rename-session', 'move-to-topic'],
      ['unpin'],
      ['kill-session'],
    ]);
  });

  it('has the Session Actions with Unbench for a Session in No Topic with no card', () => {
    expect(options('no-card')).toEqual([
      ['rename-session', 'move-to-topic'],
      ['unbench'],
      ['kill-session'],
    ]);
  });

  it('puts only Kill Session… after the Pane\'s items, as the Topic\'s menu puts Settle…', () => {
    const sections = sessionOptionsMenu({ id: '$1' as SessionId, place: 'no-card' }, null);
    expect(sections.map(endsSomething)).toEqual([false, false, true]);
    expect(cardMenu({
      card: { kind: 'topic', section: 'unbenched', mark: null }, place: 'options', dormant: false, movesBenchLine: false,
      sessionActions: [], handlers: ALL,
    }).map(endsSomething)).toEqual([false, false, false, true]);
  });
});

describe('the Mark item of a Topic card', () => {
  it.each<Mark | null>([null, 'working', 'blocked'])('is Mark as Unread on a card with mark %s', (mark) => {
    expect(topic('unbenched', { mark })[1]).toEqual(['mark-unread']);
  });

  it.each<Mark>(['unread', 'done', 'failed'])('is Mark as Read on a card with mark %s', (mark) => {
    expect(topic('unbenched', { mark })[1]).toEqual(['mark-read']);
  });
});

describe('the menu of a Dormant Topic card', () => {
  it('starts with the wake items, before the place section', () => {
    expect(topic('unbenched', { dormant: true })).toEqual([
      ['Reopen', 'Start Fresh'],
      ['bench', 'Move…', 'Move Bench Line Here', 'pin'],
      ['mark-unread'],
      ['Edit Topic…', 'Add a Session…'],
      ['Settle…', 'Forget…'],
    ]);
  });
});

describe('the menu of a Board Session card', () => {
  it('has the Session Actions of a live one, with Kill Session… last, and no Topic items', () => {
    expect(board('live-session', 'unbenched', 'working')).toEqual([
      ['bench', 'Move…', 'Move Bench Line Here', 'pin'],
      ['mark-unread'],
      ['rename-session', 'move-to-topic'],
      ['kill-session'],
    ]);
  });

  it('has the wake items and the place section on a Dormant one, and nothing to read, edit or close', () => {
    expect(board('dormant-session', 'unbenched', null, true)).toEqual([
      ['Reopen', 'Start Fresh'],
      ['bench', 'Move…', 'Move Bench Line Here', 'pin'],
    ]);
  });
});

describe('a screen that passes no handler', () => {
  it('leaves each item out, and a card with none has no menu', () => {
    const none: MenuHandlers = {
      wake: false, actions: false, editTopic: false, addSession: false, newWindowIn: false, benchLine: false, move: false, settle: false, forget: false,
    };
    expect(topic('unbenched', { dormant: true, handlers: none })).toEqual([]);
    expect(topic('unbenched', { handlers: { ...none, editTopic: true } })).toEqual([['Edit Topic…']]);
  });
});
