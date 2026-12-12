import type { BoardCard } from './board-card';

/** A card that a moved card can go next to: a Topic or a Board Session. */
export type DropAnchor = BoardCard;

/**
 * Where a moved card was dropped, as the Mac's Sidebar drag reads it: next to
 * another card, on its own side of the Bench line or across it. It is one
 * command that the Mac's rules decide: the phone sends it, and the Host Server
 * pushes the Listing that shows the result.
 */
export interface Drop {
  side: 'before' | 'after';
  anchor: DropAnchor;
}

/** What a refused drop could not do, after "Could not". */
export const DROP_LABEL = 'Move the card';
