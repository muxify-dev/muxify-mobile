import { cardKey, type BoardCard } from '@/topics/board-card';
import type { Drop, DropAnchor } from '@/topics/topic-drop';

import { rowCard, type CardRow, type HostScreenRow, type HostScreenSection } from './host-screen';

/**
 * What a tap on a target sends: one Host Write that the Mac's rules decide, a
 * drop of the card next to or onto another card, or one of the menu's orders.
 */
export type MoveTarget =
  | { kind: 'drop'; drop: Drop }
  | { kind: 'order'; action: 'bench' | 'unbench' };

export interface MoveTargets {
  /** The target of each row that has one, by the row the Host Screen draws. */
  rows: ReadonlyMap<HostScreenRow, MoveTarget>;
}

/** The words on a target, as the user reads them before the tap. */
export function moveTargetLabel(target: MoveTarget): string {
  if (target.kind === 'order') return target.action === 'bench' ? 'Bench' : 'Unbench';
  return target.drop.side === 'before' ? 'Move above' : 'Move below';
}

/** A row that is one card of the Board. */
type BoardRow = Extract<HostScreenRow, { kind: 'topic' | 'board-session' | 'unknown-card' }>;

/**
 * Cards that a move keeps a card among, in the order of the Board. A card
 * moves anywhere in its own group. The cards above the Bench line and the
 * Bench are one group, as they are one list on the Mac, so a drop on a card
 * across the line puts the card next to it, as on its own side. The Pinned
 * cards are a group of their own, so a card never goes onto or off a Pinned
 * card.
 */
type Group = BoardRow[];

/**
 * The target of every row for the picked card, a Topic or a Board Session,
 * from the sections the Host Screen draws with the Bench opened. The picked
 * card and a row that no command can name have none. No target is a move
 * that would do nothing. The Bench row is the Bench line: a tap on it takes
 * the picked card across, to the Bench or back above the line.
 */
export function moveTargets(sections: HostScreenSection[], picked: BoardCard): MoveTargets {
  const rows = new Map<HostScreenRow, MoveTarget>();
  const pinned = sections.filter((section) => section.id === 'pinned').flatMap(boardRows);
  const unpinned = sections.filter((section) => section.id === 'unbenched' || section.id === 'bench').flatMap(boardRows);
  const isPicked = (card: BoardRow) => isCard(card, picked);
  const home: Group | undefined = [pinned, unpinned].find((group) => group.some(isPicked));
  if (home === undefined) return { rows };

  const from = home.findIndex(isPicked);
  home.forEach((card, index) => {
    const anchor = anchorOf(card);
    if (index === from || anchor === null) return;
    const side = index < from ? 'before' : 'after';
    rows.set(card, { kind: 'drop', drop: { side, anchor } });
  });

  if (home === pinned) return { rows };
  const bench = sections.find((section) => section.id === 'bench');
  const line = bench?.rows.find((row) => row.kind === 'bench');
  const benched = bench?.rows.some((row) => isBoardRow(row) && isPicked(row)) ?? false;
  if (line !== undefined) rows.set(line, { kind: 'order', action: benched ? 'unbench' : 'bench' });
  return { rows };
}

/** The row of `card` among the sections, or undefined once a pushed Listing has dropped it. */
export function findCardRow(sections: HostScreenSection[], card: BoardCard): CardRow | undefined {
  return sections
    .flatMap((section) => section.rows)
    .find((row): row is CardRow => isCard(row, card));
}

function boardRows(section: HostScreenSection): BoardRow[] {
  return section.rows.filter(isBoardRow);
}

function isBoardRow(row: HostScreenRow): row is BoardRow {
  return row.kind === 'topic' || row.kind === 'board-session' || row.kind === 'unknown-card';
}

function isCard(row: HostScreenRow, card: BoardCard): boolean {
  const its = rowCard(row);
  return its !== null && cardKey(its) === cardKey(card);
}

/** The card a drop names, or null for a card this phone does not know. */
function anchorOf(card: BoardRow): DropAnchor | null {
  switch (card.kind) {
    case 'topic':
    case 'board-session':
      return rowCard(card);
    case 'unknown-card':
      return null;
  }
}
