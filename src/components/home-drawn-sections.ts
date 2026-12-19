import type { SectionRow } from '@/components/home-section-rows';
import type { ListedRow, OneListSection } from '@/domain/one-list';

/** The sections that the drawn rows make, and the id of the row that each listed row was made from. */
export function drawnSections(drawn: readonly SectionRow[]): { sections: OneListSection[]; idOf: Map<ListedRow, string> } {
  const sections: OneListSection[] = [];
  const idOf = new Map<ListedRow, string>();
  for (const item of drawn) {
    if (item.kind !== 'row' || item.section === undefined) continue;
    const row = item.sortKey === undefined || !('sortKey' in item.row) ? item.row : { ...item.row, sortKey: item.sortKey };
    const listed: ListedRow = { hostId: item.hostId ?? null, row, index: 0 };
    idOf.set(listed, item.id);
    const last = sections[sections.length - 1];
    if (last?.id === item.section) last.rows.push(listed);
    else sections.push({ id: item.section, title: null, rows: [listed] });
  }
  return { sections, idOf };
}
