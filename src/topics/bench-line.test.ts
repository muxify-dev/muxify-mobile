import type { BoardCard } from './board-card';
import { benchLineCommand, benchLineOffers, type BenchLineOffer } from './bench-line';
import type { BoardSessionId, Card, SessionId, TopicId } from './environment';

const topic = (id: string): Card => ({
  kind: 'topic', mark: null, sessions: [], topic: { id: id as TopicId, label: id, note: null, tags: [], state: 'live' },
});
const live = (session: string): Card => ({ kind: 'session', mark: null, sessions: [session as SessionId] });
const dormant = (id: string): Card => ({ kind: 'dormant_session', id: id as BoardSessionId, name: id });
const unknown: Card = { kind: 'unknown', sourceKind: 'new', mark: null, sessions: [] };

const T = (id: string): BoardCard => ({ kind: 'topic', id: id as TopicId });
const snapshot = (above: Card[], below: Card[]) => ({ unpinned: { above, below } });

const above = (move: BenchLineOffer['move']): BenchLineOffer => ({ side: 'above', move });
const below = (card: BoardCard): BenchLineOffer => ({ side: 'below', move: { kind: 'after', card } });

describe('the moves of the Bench line that a card offers', () => {
  const board = snapshot([topic('a'), live('$1'), topic('b')], [dormant('d'), topic('c')]);

  it('puts the line above a card after its upper neighbour, and offers no Below for the last card above the line', () => {
    expect(benchLineOffers(board, T('b'))).toEqual([above({ kind: 'after', card: { kind: 'live-session', session: '$1' as SessionId } })]);
    expect(benchLineOffers(board, { kind: 'live-session', session: '$1' as SessionId })).toEqual([
      above({ kind: 'after', card: T('a') }),
      below({ kind: 'live-session', session: '$1' as SessionId }),
    ]);
  });

  it('puts the line at the top for the first card, and offers no Above where the line is already there', () => {
    expect(benchLineOffers(board, T('a'))).toEqual([above({ kind: 'top' }), below(T('a'))]);
    expect(benchLineOffers(snapshot([], [topic('x')]), T('x'))).toEqual([below(T('x'))]);
  });

  it('offers no Above for the first Benched card, and Below to any Benched card', () => {
    expect(benchLineOffers(board, { kind: 'dormant-session', id: 'd' as BoardSessionId })).toEqual([
      below({ kind: 'dormant-session', id: 'd' as BoardSessionId }),
    ]);
    expect(benchLineOffers(board, T('c'))).toEqual([above({ kind: 'after', card: { kind: 'dormant-session', id: 'd' as BoardSessionId } }), below(T('c'))]);
  });

  it('offers nothing for a Pinned card, or one the snapshot does not hold', () => {
    expect(benchLineOffers(board, T('pinned'))).toEqual([]);
  });

  it('offers no Above when the card above is one this phone cannot name', () => {
    expect(benchLineOffers(snapshot([unknown, topic('a')], []), T('a'))).toEqual([]);
    expect(benchLineOffers(snapshot([unknown, topic('a'), topic('b')], []), T('a'))).toEqual([below(T('a'))]);
  });
});

describe('the command of a move', () => {
  it('is move_bench_line, with the card as the Host names it, and no target', () => {
    expect(benchLineCommand({ kind: 'top' })).toEqual({ move_bench_line: { move: { top: {} } } });
    expect(benchLineCommand({ kind: 'after', card: T('t1') })).toEqual({
      move_bench_line: { move: { after: { card: { topic: { ref: { id: 't1' } } } } } },
    });
  });
});
