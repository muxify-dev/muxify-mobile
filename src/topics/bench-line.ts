import type { SFSymbol } from 'expo-symbols';

import { cardRef, type BoardCard } from './board-card';
import type { Card, EnvironmentSnapshot } from './environment';

/**
 * Where a card's menu puts the Bench line, MuxifyCore's `BenchLineMove`
 * without Raise and Lower, which stay on the Mac: directly after a card, or
 * above the first card that is not Pinned.
 */
export type BenchLineMove = { kind: 'after'; card: BoardCard } | { kind: 'top' };

/** The side of a card that the line goes to. */
export type BenchLineSide = 'above' | 'below';

/** One move of the line that a card's menu offers. */
export interface BenchLineOffer {
  side: BenchLineSide;
  move: BenchLineMove;
}

/** The Mac's words for the two moves. */
export const BENCH_LINE_LABEL: Record<BenchLineSide, string> = {
  above: 'Move Bench Line Above',
  below: 'Move Bench Line Below',
};

/** SF Symbol of each move in the menu. */
export const BENCH_LINE_ICON: Record<BenchLineSide, SFSymbol> = {
  above: 'arrow.up.to.line',
  below: 'arrow.down.to.line',
};

/** The `move_bench_line` command of a move. The Host takes no target for it. */
export function benchLineCommand(move: BenchLineMove): Readonly<Record<string, unknown>> {
  return { move_bench_line: { move: move.kind === 'top' ? { top: {} } : { after: { card: cardRef(move.card) } } } };
}

/**
 * The moves of the line that this card's menu offers, from the newest
 * snapshot. Below puts the line directly after the card, so the card and
 * every card above it show. Above puts it directly after the card above this
 * one among the cards that are not Pinned, or at the top when there is none,
 * so this card goes to the Bench. A move that would change nothing is not
 * offered, and a Pinned card, one the snapshot does not hold, or one whose
 * upper neighbour this phone cannot name has none of it.
 */
export function benchLineOffers(snapshot: Pick<EnvironmentSnapshot, 'unpinned'>, card: BoardCard): BenchLineOffer[] {
  const { above, below } = snapshot.unpinned;
  const cards = [...above, ...below];
  const index = cards.findIndex((candidate) => namesCard(candidate, card));
  if (index === -1) return [];
  const offers: BenchLineOffer[] = [];
  const lineAbove = index === above.length;
  const neighbour = index === 0 ? null : boardCardOf(cards[index - 1]!);
  if (!lineAbove && neighbour !== undefined) {
    offers.push({ side: 'above', move: neighbour === null ? { kind: 'top' } : { kind: 'after', card: neighbour } });
  }
  if (index !== above.length - 1) offers.push({ side: 'below', move: { kind: 'after', card } });
  return offers;
}

/** The card a snapshot card is on the wire, or undefined for one this phone cannot name. */
function boardCardOf(card: Card): BoardCard | undefined {
  switch (card.kind) {
    case 'topic':
      return { kind: 'topic', id: card.topic.id };
    case 'session':
      return { kind: 'live-session', session: card.sessions[0] };
    case 'dormant_session':
      return { kind: 'dormant-session', id: card.id };
    case 'unknown':
      return undefined;
  }
}

function namesCard(candidate: Card, card: BoardCard): boolean {
  const named = boardCardOf(candidate);
  if (named === undefined || named.kind !== card.kind) return false;
  switch (card.kind) {
    case 'topic':
      return named.kind === 'topic' && named.id === card.id;
    case 'live-session':
      return named.kind === 'live-session' && named.session === card.session;
    case 'dormant-session':
      return named.kind === 'dormant-session' && named.id === card.id;
  }
}
