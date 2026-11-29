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
  switch (target.drop.kind) {
    case 'place':
      return target.drop.side === 'before' ? 'Move above' : 'Move below';
    case 'trade':
      return 'Trade';
  }
}

/** A row that is one card of the Board. */
type BoardRow = Extract<HostScreenRow, { kind: 'topic' | 'board-session' | 'unknown-card' }>;

/**
 * Cards that a move keeps a card among. A card moves anywhere in its own
 * group. The cards above the Bench line and the Bench also reach each other
 * across the line: a Trade, or the Bench row's own Bench or Unbench. The
 * Pinned cards are a group of their own, so a card never goes onto or off a
 * Pinned card.
 */
interface Group {
  section: HostScreenSection['id'];
  cards: BoardRow[];
  acrossLine: boolean;
}

/**
 * The target of every row for the picked card, a Topic or a Board Session,
 * from the sections the Host Screen draws with the Bench opened. The picked
 * card and a row that no command can name have none. No target is a move
 * that would do nothing. The Bench row is the Bench line: a tap on it takes
 * the picked card across, to the Bench or back above the line.
 */
export function moveTargets(sections: HostScreenSection[], picked: BoardCard): MoveTargets {
  const rows = new Map<HostScreenRow, MoveTarget>();
  const groups = sections.flatMap(groupsOf);
  const isPicked = (card: BoardRow) => isCard(card, picked);
  const home = groups.find((group) => group.cards.some(isPicked));
  if (home === undefined) return { rows };

  const from = home.cards.findIndex(isPicked);
  home.cards.forEach((card, index) => {
    const anchor = anchorOf(card);
    if (index === from || anchor === null) return;
    const side = index < from ? 'before' : 'after';
    rows.set(card, { kind: 'drop', drop: { kind: 'place', side, anchor } });
  });

  if (!home.acrossLine) return { rows };
  for (const group of groups) {
    if (group === home || !group.acrossLine) continue;
    for (const card of group.cards) {
      const anchor = anchorOf(card);
      if (anchor !== null) rows.set(card, { kind: 'drop', drop: { kind: 'trade', with: anchor } });
    }
  }

  const line = sections.find((section) => section.id === 'bench')?.rows.find((row) => row.kind === 'bench');
  if (line !== undefined) rows.set(line, { kind: 'order', action: home.section === 'bench' ? 'unbench' : 'bench' });
  return { rows };
}

/** The row of `card` among the sections, or undefined once a pushed Listing has dropped it. */
export function findCardRow(sections: HostScreenSection[], card: BoardCard): CardRow | undefined {
  return sections
    .flatMap((section) => section.rows)
    .find((row): row is CardRow => isCard(row, card));
}

function groupsOf(section: HostScreenSection): Group[] {
  const cards = section.rows.filter(isBoardRow);
  if (cards.length === 0) return [];
  switch (section.id) {
    case 'pinned':
      return [{ section: section.id, cards, acrossLine: false }];
    case 'unbenched':
    case 'bench':
      return [{ section: section.id, cards, acrossLine: true }];
    default:
      return [];
  }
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
