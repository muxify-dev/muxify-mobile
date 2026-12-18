import { cardKey, type BoardCard } from '@/topics/board-card';
import { compareKeys, LONGEST_PUT, newKeyBetween, type DigitSource, type SortKey } from '@/topics/sort-key';
import type { Drop, DropAnchor } from '@/topics/topic-drop';

import { rowCard, type CardRow, type HostScreenRow } from './host-screen';
import type { ListedRow, OneListSection } from './one-list';

/**
 * What a tap on a target sends, to the picked card's own Host: a drop of the
 * card next to a card of that Host, which the Host's rules decide (a Host with
 * no keys); a put of the card at a key that the phone chose between the two
 * neighbours it sees (ADR 0082); or one of the menu's orders.
 */
export type MoveTarget =
  | { kind: 'drop'; drop: Drop }
  /**
   * `pastLine`: the key is past the Host's Bench line, so the card goes to the
   * Bench. A Board Session that goes there leaves the Board (ADR 0044).
   */
  | { kind: 'put'; side: 'before' | 'after'; key: SortKey; pastLine: boolean }
  | { kind: 'order'; action: 'bench' | 'unbench' };

export interface MoveTargets {
  /** The target of each row that has one, by the row of the list. */
  rows: ReadonlyMap<ListedRow, MoveTarget>;
}

/** The card that moves, and the Host that keeps it: a card cannot leave its Host. */
export interface PickedCard {
  hostId: string;
  card: BoardCard;
}

/** What the move needs to know of each Host's place for its cards. */
export interface HostPlace {
  /** Whether the Host sent the key of every card, so a put can name a place. */
  keyed: boolean;
  /** Where the Host's Bench line is on the scale, which a put never crosses. */
  lineKey?: SortKey;
}

/** The words on a target, as the user reads them before the tap. */
export function moveTargetLabel(target: MoveTarget): string {
  if (target.kind === 'order') return target.action === 'bench' ? 'Bench' : 'Unbench';
  const side = target.kind === 'drop' ? target.drop.side : target.side;
  return side === 'before' ? 'Move above' : 'Move below';
}

/** A row that is one card of a Board, listed under its Host. */
type BoardRow = ListedRow & { hostId: string; row: Extract<HostScreenRow, { kind: 'topic' | 'board-session' | 'unknown-card' }> };

function isBoardRow(listed: ListedRow): listed is BoardRow {
  return listed.hostId !== null && (listed.row.kind === 'topic' || listed.row.kind === 'board-session' || listed.row.kind === 'unknown-card');
}

/**
 * The target of every row for the picked card, a Topic or a Board Session,
 * from the sections of the one list with the Bench opened. The picked card and
 * a row that no command can name have none. No target is a move that would do
 * nothing, or that the card's Host could not keep.
 *
 * A card moves anywhere in its group, which holds the cards of every Host: the
 * Pinned cards are a group, and the cards above the Bench line and the Bench
 * are the other, as they are one list on the Mac. A card of a Host with keys
 * is put at a key between the two cards it would stand between, so it never
 * goes where its own Host's Bench line would put it on the other side. A card
 * of a Host with no keys moves among the cards of its own Host. The Bench row
 * is the Bench line: a tap on it takes the picked card across, to the Bench or
 * back above the line.
 */
export function moveTargets(
  sections: OneListSection[],
  picked: PickedCard,
  hosts: ReadonlyMap<string, HostPlace>,
  digit?: DigitSource,
): MoveTargets {
  const rows = new Map<ListedRow, MoveTarget>();
  const inSections = (...ids: OneListSection['id'][]) => sections.filter((section) => ids.includes(section.id));
  const pinned = inSections('pinned');
  const unpinned = inSections('unbenched', 'bench');
  const isPicked = (listed: ListedRow) => isBoardRow(listed) && listed.hostId === picked.hostId && sameCard(listed.row, picked.card);
  const home = [pinned, unpinned].find((group) => group.some((section) => section.rows.some(isPicked)));
  if (home === undefined) return { rows };

  const place = hosts.get(picked.hostId);
  const group = home.flatMap((section) => section.rows).filter(isBoardRow);
  const from = group.findIndex(isPicked);
  const sideOf = (listed: BoardRow) => (group.indexOf(listed) < from ? 'before' : 'after');

  if (place?.keyed === true) {
    for (const section of home) {
      // A Host with no line key has every card above its line, as its BenchLineCut reads it: no key can put a card past it.
      if (section.id === 'bench' && home === unpinned && place.lineKey === undefined) continue;
      // The neighbours are the cards of the section the card would stand in, without the card itself.
      const neighbours = section.rows.filter(isBoardRow).filter((listed) => !isPicked(listed) && hosts.get(listed.hostId)?.keyed === true);
      neighbours.forEach((listed, at) => {
        const side = sideOf(listed);
        const key = keyFor(side, neighbours, at, section.id === 'bench', home === unpinned ? place.lineKey : undefined, digit);
        if (key !== null) rows.set(listed, { kind: 'put', side, key, pastLine: section.id === 'bench' });
      });
    }
  } else {
    for (const listed of group) {
      const anchor = anchorOf(listed.row);
      if (isPicked(listed) || listed.hostId !== picked.hostId || anchor === null) continue;
      rows.set(listed, { kind: 'drop', drop: { side: sideOf(listed), anchor } });
    }
  }

  if (home === pinned) return { rows };
  const bench = inSections('bench')[0];
  const line = bench?.rows.find((listed) => listed.row.kind === 'bench');
  const benched = bench?.rows.some(isPicked) ?? false;
  if (line !== undefined) rows.set(line, { kind: 'order', action: benched ? 'unbench' : 'bench' });
  return { rows };
}

/**
 * The key that puts the picked card directly before or after `neighbours[at]`:
 * between that card's key and the key of the card on the other side of the
 * gap. Past the Bench line, the key stays above the Host's line key, and above
 * it, below. Null when no key fits: the neighbours' keys do not part, or the
 * line is in the way.
 */
function keyFor(side: 'before' | 'after', neighbours: readonly BoardRow[], at: number, benched: boolean, lineKey: SortKey | undefined, digit?: DigitSource): SortKey | null {
  const key = (listed: BoardRow | undefined) => listed?.row.sortKey ?? null;
  let lower = side === 'before' ? key(neighbours[at - 1]) : key(neighbours[at]);
  let upper = side === 'before' ? key(neighbours[at]) : key(neighbours[at + 1]);
  if (lineKey !== undefined) {
    if (benched && (lower === null || compareKeys(lower, lineKey) < 0)) lower = lineKey;
    if (!benched && (upper === null || compareKeys(upper, lineKey) > 0)) upper = lineKey;
  }
  if (lower !== null && upper !== null && compareKeys(lower, upper) >= 0) return null;
  const made = newKeyBetween(lower, upper, digit);
  return made !== null && made.length <= LONGEST_PUT ? made : null;
}

/** The row of `card` among the sections, or undefined once a pushed Listing has dropped it. */
export function findCardRow(sections: OneListSection[], hostId: string, card: BoardCard): (ListedRow & { row: CardRow }) | undefined {
  return sections
    .flatMap((section) => section.rows)
    .find((listed): listed is ListedRow & { row: CardRow } => listed.hostId === hostId && sameCard(listed.row, card));
}

function sameCard(row: HostScreenRow, card: BoardCard): boolean {
  const its = rowCard(row);
  return its !== null && cardKey(its) === cardKey(card);
}

/** The card a drop names, or null for a card this phone does not know. */
function anchorOf(row: BoardRow['row']): DropAnchor | null {
  switch (row.kind) {
    case 'topic':
    case 'board-session':
      return rowCard(row);
    case 'unknown-card':
      return null;
  }
}
