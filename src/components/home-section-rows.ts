import { useMemo } from 'react';

import { rowHeight } from '@/components/host-screen-row-height';
import { CARD_GAP, groupPlace, HOST_GAP, type GroupPlace } from '@/components/home-list-parts';
import { rowKey } from '@/components/host-screen-row-view';
import type { Listing } from '@/domain/host-listing';
import {
  firstReadAnswered,
  hostScreen,
  hostScreenTabs,
  tabOnShow,
  type HostScreenInput,
  type HostScreenRow,
  type HostScreenTab,
  type OpenableRow,
} from '@/domain/host-screen';
import type { HostStrip } from '@/domain/host-strip';
import type { OneListSection } from '@/domain/one-list';
import type { SortKey } from '@/topics/sort-key';
import type { HeldRow } from '@/domain/touch-hold';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import { lastReceived, type Freshness, type HostTopics } from '@/topics/host-topics';

/** The id of a Host's header among Home's scroll targets. */
export const headerId = (hostId: string) => `${hostId}:header`;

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
 * The one line at the top of Home's one list: the Hosts that are not live, or
 * what a move says. It is the first row, so it scrolls with the list.
 */
export interface StripItem {
  kind: 'strip';
  id: string;
  height: string;
  strip: HostStrip | null;
  moving: string | null;
}

/**
 * What a section tells the Touch hold, in display order: its header, then each
 * title and row. The hold keeps their order, and `height` says when one grows.
 */
export type SectionRow = HeldRow & ({ kind: 'header' } | GroupItem | StripItem);

/**
 * A row of the order that the hold keeps, with the content of the newest one:
 * the place and the space under a card are of the order, the row and the text
 * of the content.
 */
export function refreshSectionRow(shown: SectionRow, newest: SectionRow): SectionRow {
  if (shown.kind === 'row' && newest.kind === 'row') return { ...shown, row: newest.row };
  if (shown.kind === 'title' && newest.kind === 'title') return { ...shown, text: newest.text };
  if (shown.kind === 'strip' && newest.kind === 'strip') return newest;
  return shown;
}

/**
 * What the order wait needs of a row (ADR 0083): the Host that orders it, for a
 * row of the one list that has a Host (a card, an opened Session), and whether
 * it is the strip line's slot. The Sessions view's rows have no Host here: its
 * sections are held by the Touch hold only.
 */
export function describeSectionRow(row: SectionRow): { host: string | null; line: boolean } {
  return { host: row.kind === 'row' ? row.hostId ?? null : null, line: row.kind === 'strip' };
}

/**
 * The Board's groups as cards: one for each section, except that the No Topic
 * row joins the Bench row's card, which is then the last. A group's title goes
 * above its card, not in it.
 */
function groupItems(hostId: string, sections: ReturnType<typeof hostScreen>): GroupItem[] {
  const cards: (typeof sections)[] = [];
  sections.forEach((section, at) => {
    if (section.id === 'no-topic' && sections[at - 1]?.id === 'bench') cards[cards.length - 1]!.push(section);
    else cards.push([section]);
  });
  return cards.flatMap((card, cardAt) => {
    const title = card[0]!.title;
    const rows = card.flatMap((section) => section.rows.map((row, index) => ({ section, row, index })));
    const gapBelow = cardAt === cards.length - 1 ? HOST_GAP : CARD_GAP;
    return [
      ...(title === null ? [] : [{ kind: 'title', id: `${hostId}:title:${card[0]!.id}`, height: 'title', text: title } as const]),
      ...rows.map(({ row, index }, at) => ({
        kind: 'row',
        id: `${hostId}:${rowKey(row, index)}`,
        height: rowHeight(row),
        row,
        place: groupPlace(at, rows.length),
        gapBelow,
      }) as const),
    ];
  });
}

/** What a section's rows are built from: the Host's state and the user's own choices. */
export interface SectionSource {
  hostId: string;
  view: HostScreenTab;
  collapsed: boolean;
  listing: Listing;
  topics: HostTopics;
  problem: HostScreenInput['problem'];
  freshness: Freshness;
  opened: ReadonlySet<OpenableRow>;
}

/**
 * What the Touch hold sees of a section, in display order (ADR 0081): the
 * header, then each title and row.
 */
export function sectionRows({ hostId, view, collapsed, listing, topics, problem, freshness, opened }: SectionSource) {
  const input: Omit<HostScreenInput, 'opened'> = { tab: tabOnShow(view, hostScreenTabs(topics)), listing, topics, problem, freshness };
  const sections = hostScreen({ ...input, opened });
  const answered = firstReadAnswered(input);
  const newest: SectionRow[] = [
    { kind: 'header', id: headerId(hostId), height: 'header' },
    ...(collapsed || !answered ? [] : groupItems(hostId, sections)),
  ];
  return { newest };
}

/**
 * `sectionRows`, made again only when something it reads changed, so the rows
 * keep their identity (a new array is a new report to the hold).
 * `home-section-rows.test.tsx` fails when a change of the Listing leaves the
 * memo key as it was.
 */
export function useSectionRows(source: SectionSource) {
  // The hooks make a new object of the same fields in each render: one identity for each.
  const topics = useShallowStable(source.topics);
  const freshness = useShallowStable(source.freshness);
  const problem = useShallowStable(source.problem);
  const { hostId, view, collapsed, listing, opened } = source;
  const listingKey = lastReceived(topics) ?? ('sessions' in listing ? listing.sessions : null);
  const message = 'message' in listing ? listing.message : null;
  // `listing` is read through `listingKey`, its phase and its message.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => sectionRows({ hostId, view, collapsed, listing, topics, problem, freshness, opened }), [hostId, view, topics, freshness, problem, listingKey, listing.phase, message, opened, collapsed]);
}
