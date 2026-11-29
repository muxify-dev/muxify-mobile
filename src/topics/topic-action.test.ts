import type { BoardCard } from './board-card';
import type { Mark } from './environment';
import {
  allowsFullSwipe,
  closeAlert,
  boardActions,
  menuReadAction,
  readAction,
  type CardSection,
  type ReadAction,
  type TopicAction,
  TOPIC_ACTION_LABEL,
} from './topic-action';

describe('the placing actions of a card', () => {
  it.each<[CardSection, TopicAction[]]>([
    ['pinned', ['unpin']],
    ['unbenched', ['pin', 'bench']],
    ['bench', ['pin', 'unbench']],
  ])('in %s', (section, expected) => {
    expect(boardActions({ section })).toEqual(expected);
  });
});

describe('the Mark item of a card menu', () => {
  const mark = (kind: BoardCard['kind'], cardMark: Mark | null) => menuReadAction({ kind, mark: cardMark });

  it.each<Mark | null>([null, 'working', 'blocked'])('is Mark as Unread on a card with no unread, done or failed mark (%s)', (cardMark) => {
    expect(mark('topic', cardMark)).toBe('mark-unread');
    expect(mark('live-session', cardMark)).toBe('mark-unread');
  });

  it.each<Mark>(['unread', 'done', 'failed'])('is Mark as Read on a card that shows %s', (cardMark) => {
    expect(mark('topic', cardMark)).toBe('mark-read');
    expect(mark('live-session', cardMark)).toBe('mark-read');
  });

  it('is none on a Dormant Board Session, which has no Agents', () => {
    expect(mark('dormant-session', null)).toBeNull();
  });

  it.each<Mark>(['working', 'blocked'])('leaves the swipe with no button on a %s card, which the menu widens', (cardMark) => {
    expect(readAction({ kind: 'topic', mark: cardMark })).toBeNull();
  });
});

describe('the confirm alert of Settle… and Forget…', () => {
  it('offers Settle and Settle and Stop Sessions, and says the Worktrees stay', () => {
    expect(closeAlert('settle', 'Fix login')).toEqual({
      title: 'Settle Fix login?',
      message: 'Settle keeps its Sessions running. Its Worktrees stay in both cases.',
      keep: 'settle',
      stop: 'settle-stopping-sessions',
    });
  });

  it('offers Forget and Forget and Stop Sessions, and says the Worktrees stay as Settle does', () => {
    const alert = closeAlert('forget', 'Fix login');
    expect(alert).toMatchObject({ title: 'Forget Fix login?', keep: 'forget', stop: 'forget-stopping-sessions' });
    expect(alert.message).toContain('keeps its Sessions running');
    expect(alert.message).toContain('Its Worktrees stay in both cases.');
    expect(TOPIC_ACTION_LABEL[alert.keep]).toBe('Forget');
    expect(TOPIC_ACTION_LABEL[alert.stop]).toBe('Forget and Stop Sessions');
  });
});

describe('Mark as Read or Mark as Unread on a card', () => {
  it.each<[Mark | null, ReadAction | null]>([
    ['unread', 'mark-read'],
    [null, 'mark-unread'],
    ['done', 'mark-read'],
    ['failed', 'mark-read'],
    ['working', null],
    ['blocked', null],
  ])('with mark %s offers %s on a Topic and on a live Board Session', (mark, expected) => {
    expect(readAction({ kind: 'topic', mark })).toBe(expected);
    expect(readAction({ kind: 'live-session', mark })).toBe(expected);
  });

  it('offers nothing on a Dormant Board Session', () => {
    expect(readAction({ kind: 'dormant-session', mark: null })).toBeNull();
  });

  it('lets a full swipe run Read only', () => {
    expect(allowsFullSwipe('mark-read')).toBe(true);
    expect(allowsFullSwipe('mark-unread')).toBe(false);
  });
});
