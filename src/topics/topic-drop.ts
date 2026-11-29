import type { BoardCard } from './board-card';

/** A card that a moved card can go next to: a Topic or a Board Session. */
export type DropAnchor = BoardCard;

/**
 * Where a moved card was dropped, as the Mac's Sidebar drag reads it. Each is
 * one command that the Mac's rules decide: the phone sends it, and the Host
 * Server pushes the Listing that shows the result.
 */
export type Drop =
  /** In its own section, next to another card. */
  | { kind: 'place'; side: 'before' | 'after'; anchor: DropAnchor }
  /** Across the Bench line, on a card: the two exchange their positions. */
  | { kind: 'trade'; with: BoardCard };

/** What a refused drop could not do, after "Could not". */
export const DROP_LABEL: Record<Drop['kind'], string> = {
  place: 'Move the card',
  trade: 'Trade the cards',
};
