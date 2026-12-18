import { useMemo } from 'react';

import { rowHeight } from '@/components/host-screen-row-height';
import { CARD_GAP, groupPlace, HOST_GAP, type GroupPlace } from '@/components/home-list-parts';
import { rowKey } from '@/components/host-screen-row-view';
import type { Listing } from '@/domain/host-listing';
import {
  cardOf,
  firstReadAnswered,
  hostScreen,
  hostScreenTabs,
  tabOnShow,
  type HostScreenInput,
  type HostScreenRow,
  type HostScreenTab,
  type OpenableRow,
} from '@/domain/host-screen';
import { findCardRow, moveTargets } from '@/domain/host-screen-move';
import type { HeldRow } from '@/domain/touch-hold';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import type { BoardCard } from '@/topics/board-card';
import { lastReceived, type Freshness, type HostTopics } from '@/topics/host-topics';

/** The id of a Host's header among Home's scroll targets. */
export const headerId = (hostId: string) => `${hostId}:header`;

/**
 * One direct child of Home's list: a group's title above its card, or one row
 * of a card, with the place it has in the card and the space under the card.
 */
export type GroupItem =
  | { kind: 'title'; id: string; height: string; text: string }
  | { kind: 'row'; id: string; height: string; row: HostScreenRow; place: GroupPlace; gapBelow: number };

/**
 * What a section tells the Touch hold, in display order: its header, then each
 * title and row. The hold keeps their order, and `height` says when one grows.
 */
export type SectionRow = HeldRow & ({ kind: 'header' } | GroupItem);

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
  /** The card the user moves, or null. */
  moving: BoardCard | null;
}

/**
 * What the Touch hold sees of a section, in display order (ADR 0081): the
 * header, then each title and row; and the card that a move picked, with the
 * targets it offers.
 */
export function sectionRows({ hostId, view, collapsed, listing, topics, problem, freshness, opened, moving }: SectionSource) {
  const input: Omit<HostScreenInput, 'opened'> = { tab: tabOnShow(view, hostScreenTabs(topics)), listing, topics, problem, freshness };
  // A move opens the Bench: a card cannot go where the list hides it.
  const benchOpened = new Set([...opened, 'bench' as const]);
  const movingSections = moving === null ? [] : hostScreen({ ...input, opened: benchOpened });
  // A Listing pushed during the move can drop the picked card, and the move ends with it.
  const picked = moving === null ? undefined : findCardRow(movingSections, moving);
  const targets = picked === undefined ? null : moveTargets(movingSections, cardOf(picked));
  const sections = targets === null ? hostScreen({ ...input, opened }) : movingSections;
  const answered = firstReadAnswered(input);
  const newest: SectionRow[] = [
    { kind: 'header', id: headerId(hostId), height: 'header' },
    ...(collapsed || !answered ? [] : groupItems(hostId, sections)),
  ];
  return { newest, picked, targets };
}

/**
 * `sectionRows`, made again only when something it reads changed, so the rows
 * keep their identity between renders (a new array is a new report to the
 * hold). The Listing is derived from what the Host pushed (`lastReceived`) or
 * is a state of the hook, so its identity, with its phase and message, says
 * when it changed: `home-section-rows.test.tsx` fails when a change of the
 * Listing leaves this key as it was.
 */
export function useSectionRows(source: SectionSource) {
  // The hooks make a new object of the same fields in each render: one identity for each.
  const topics = useShallowStable(source.topics);
  const freshness = useShallowStable(source.freshness);
  const problem = useShallowStable(source.problem);
  const { hostId, view, collapsed, listing, opened, moving } = source;
  const listingKey = lastReceived(topics) ?? ('sessions' in listing ? listing.sessions : null);
  const message = 'message' in listing ? listing.message : null;
  // `listing` is read through `listingKey`, its phase and its message.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => sectionRows({ hostId, view, collapsed, listing, topics, problem, freshness, opened, moving }), [hostId, view, topics, freshness, problem, listingKey, listing.phase, message, opened, moving, collapsed]);
}
