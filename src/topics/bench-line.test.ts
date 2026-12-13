import type { BoardCard } from './board-card';
import { benchLineCommand, movesBenchLine } from './bench-line';
import type { BoardSessionId, Card, SessionId, TopicId } from './environment';

const topic = (id: string): Card => ({
  kind: 'topic', mark: null, sessions: [], topic: { id: id as TopicId, label: id, note: null, state: 'live' },
});
const live = (session: string): Card => ({ kind: 'session', mark: null, sessions: [session as SessionId] });
const dormant = (id: string): Card => ({ kind: 'dormant_session', id: id as BoardSessionId, name: id });

const T = (id: string): BoardCard => ({ kind: 'topic', id: id as TopicId });
const snapshot = (above: Card[], below: Card[]) => ({ unpinned: { above, below } });

describe('Move Bench Line Here', () => {
  const board = snapshot([topic('a'), live('$1'), topic('b')], [dormant('d'), topic('c')]);

  it('is offered on each card above the line but the last one, where the line already is', () => {
    expect(movesBenchLine(board, T('a'))).toBe(true);
    expect(movesBenchLine(board, { kind: 'live-session', session: '$1' as SessionId })).toBe(true);
    expect(movesBenchLine(board, T('b'))).toBe(false);
  });

  it('is offered on each Benched card', () => {
    expect(movesBenchLine(board, { kind: 'dormant-session', id: 'd' as BoardSessionId })).toBe(true);
    expect(movesBenchLine(board, T('c'))).toBe(true);
  });

  it('is not offered on a Pinned card, or one the snapshot does not hold', () => {
    expect(movesBenchLine(board, T('pinned'))).toBe(false);
  });
});

describe('the command of Move Bench Line Here', () => {
  it('is move_bench_line after the card, as the Host names it, with no target', () => {
    expect(benchLineCommand(T('t1'))).toEqual({
      move_bench_line: { move: { after: { card: { topic: { ref: { id: 't1' } } } } } },
    });
  });
});
