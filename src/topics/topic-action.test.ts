import type { BoardCard } from './board-card';
import type { EnvironmentSnapshot, Mark, SessionId } from './environment';
import {
  benchAction,
  closeAlert,
  menuReadAction,
  pinAction,
  readAction,
  sessionMenuCard,
  type CardSection,
  type ReadAction,
  type TopicAction,
  TOPIC_ACTION_LABEL,
} from './topic-action';

describe('the placing actions of a card', () => {
  it.each<[CardSection, TopicAction | null, TopicAction]>([
    ['pinned', null, 'unpin'],
    ['unbenched', 'bench', 'pin'],
    ['bench', 'unbench', 'pin'],
  ])('in %s', (section, bench, pin) => {
    expect(benchAction({ section })).toBe(bench);
    expect(pinAction({ section })).toBe(pin);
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

  it.each<Mark>(['working', 'blocked'])('has no Read item of its own on a %s card, which the menu widens', (cardMark) => {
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
});

describe('the card of a live Board Session, for its menu in ⋯', () => {
  const session = (id: string, mark: Mark | null = null) => ({ kind: 'session' as const, mark, sessions: [id as SessionId] as [SessionId] });
  const snapshot = {
    pinned: [session('$1', 'unread')],
    unpinned: { above: [session('$2')], below: [] },
  } as unknown as Pick<EnvironmentSnapshot, 'pinned' | 'unpinned'>;

  it('has the section and the mark of the Session\'s card', () => {
    expect(sessionMenuCard(snapshot, '$1' as SessionId)).toEqual({ kind: 'live-session', section: 'pinned', mark: 'unread' });
    expect(sessionMenuCard(snapshot, '$2' as SessionId)).toEqual({ kind: 'live-session', section: 'unbenched', mark: null });
  });

  it('is none for a Session with no card', () => {
    expect(sessionMenuCard(snapshot, '$3' as SessionId)).toBeNull();
  });
});
