import type { SFSymbol } from 'expo-symbols';

import { cardRef, type BoardCard } from './board-card';
import type { Card, EnvironmentSnapshot } from './environment';

/** The name of the menu item that puts the Bench line directly below its card. */
export const BENCH_LINE_LABEL = 'Move Bench Line Here';

export const BENCH_LINE_ICON: SFSymbol = 'arrow.down.to.line';

/**
 * The `move_bench_line` command that puts the line directly after the card,
 * MuxifyCore's `BenchLineMove.after`. The Host takes no target for it. The
 * Mac's other moves of the line (Raise, Lower, Top) stay on the Mac.
 */
export function benchLineCommand(card: BoardCard): Readonly<Record<string, unknown>> {
  return { move_bench_line: { move: { after: { card: cardRef(card) } } } };
}

/**
 * Whether Move Bench Line Here changes something for this card, from the
 * newest snapshot: it does unless the line is already directly below it. The
 * card and every card above it then show. A Pinned card, or one the snapshot
 * does not hold, has none.
 */
export function movesBenchLine(snapshot: Pick<EnvironmentSnapshot, 'unpinned'>, card: BoardCard): boolean {
  const { above, below } = snapshot.unpinned;
  const index = [...above, ...below].findIndex((candidate) => namesCard(candidate, card));
  return index !== -1 && index !== above.length - 1;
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
