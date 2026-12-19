import { CARD_GAP, groupPlace, HOST_GAP } from '@/components/home-list-parts';
import type { SectionRow } from '@/components/home-section-rows';
import { rowHeight } from '@/components/host-screen-row-height';
import { rowKey } from '@/components/host-screen-row-view';
import type { OneListSection } from '@/domain/one-list';
import type { HostStrip } from '@/domain/host-strip';

/** The ids of the strip line and of the rows with no Host in Home's scroll targets. */
export const LIST = 'list';

/** The strip line as the Touch hold's first row, or none when no Host is not live and no card moves. */
export function stripItems(strip: HostStrip | null, moving: string | null): Extract<SectionRow, { kind: 'strip' }>[] {
  return strip === null && moving === null ? [] : [{
    kind: 'strip',
    id: `${LIST}:strip`,
    height: moving !== null ? 'moving' : `strip:${strip?.kind}`,
    strip,
    moving,
  }];
}

/**
 * The Board's groups as cards: one for each section, except that the No Topic
 * row joins the Bench row's card, which is then the last. A group's title goes
 * above its card, not in it.
 */
export function listItems(sections: readonly OneListSection[]): Extract<SectionRow, { kind: 'title' | 'row' }>[] {
  const cards: OneListSection[][] = [];
  sections.forEach((section, at) => {
    if (section.id === 'no-topic' && sections[at - 1]?.id === 'bench') cards[cards.length - 1]!.push(section);
    else cards.push([section]);
  });
  return cards.flatMap((card, cardAt) => {
    const title = card[0]!.title;
    const rows = card.flatMap((section) => section.rows.map((listed) => ({ ...listed, section: section.id })));
    const gapBelow = cardAt === cards.length - 1 ? HOST_GAP : CARD_GAP;
    return [
      ...(title === null ? [] : [{ kind: 'title', id: `${LIST}:title:${card[0]!.id}:${title}`, height: 'title', text: title } as const]),
      ...rows.map(({ hostId, row, index, section }, at) => ({
        kind: 'row',
        id: `${hostId ?? LIST}:${rowKey(row, index)}`,
        height: rowHeight(row),
        hostId,
        row,
        place: groupPlace(at, rows.length),
        gapBelow,
        section,
        ...('sortKey' in row && row.sortKey !== undefined ? { sortKey: row.sortKey } : {}),
      }) as const),
    ];
  });
}
