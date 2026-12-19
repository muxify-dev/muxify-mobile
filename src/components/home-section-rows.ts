import type { GroupPlace } from '@/components/home-list-parts';
import type { HostScreenRow } from '@/domain/host-screen';
import type { OneListSection } from '@/domain/one-list';
import type { SortKey } from '@/topics/sort-key';
import type { HeldRow } from '@/domain/touch-hold';

/**
 * One direct child of Home's list: a group's title above its card, or one row
 * of a card, with the place it has in the card and the space under the card.
 */
export type GroupItem =
  | { kind: 'title'; id: string; height: string; text: string }
  /** `hostId`: the Host of a row of Home's one list, or null for a row of none (the Bench row). */
  | {
      kind: 'row';
      id: string;
      height: string;
      hostId?: string | null;
      row: HostScreenRow;
      place: GroupPlace;
      gapBelow: number;
      /** The section of the one list that the row is in, and the key that put it there: of the order, like `place`, so a row drawn in a held place keeps the key of that place. */
      section?: OneListSection['id'];
      sortKey?: SortKey;
    };

/**
 * What a section tells the Touch hold, in display order: each title and row. The hold keeps their order, and `height` says when one grows.
 */
export type SectionRow = HeldRow & GroupItem;

/**
 * A row of the order that the hold keeps, with the content of the newest one:
 * the place and the space under a card are of the order, the row and the text
 * of the content.
 */
export function refreshSectionRow(shown: SectionRow, newest: SectionRow): SectionRow {
  if (shown.kind === 'row' && newest.kind === 'row') return { ...shown, row: newest.row };
  if (shown.kind === 'title' && newest.kind === 'title') return { ...shown, text: newest.text };
  return shown;
}

/**
 * What the order wait needs of a row (ADR 0083): the Host that orders it, for a
 * row of the one list that has a Host (a card, an opened Session). The
 * Sessions view's rows have no Host here: its sections are held by the Touch
 * hold only.
 */
export function describeSectionRow(row: SectionRow): { host: string | null } {
  return { host: row.kind === 'row' ? row.hostId ?? null : null };
}
