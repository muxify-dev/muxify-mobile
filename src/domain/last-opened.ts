import type { HostScreenRow } from '@/domain/host-screen';
import type { HostBoard } from '@/domain/one-list';
import type { LastOpened } from '@/storage/records';

/** Whether a row of Home's list is the one that Home marks as the Last Opened. */
export type IsLastOpened = (hostId: string | null | undefined, row: HostScreenRow) => boolean;

const NO_ROW: IsLastOpened = () => false;

/**
 * Picks the one row that Home marks (ADR 0115), from the newest Listings of
 * the Hosts. The Topic card or the Board Session card of the owner comes
 * first. With no such card, it is the Session's own row: in the Sessions view,
 * in the open No Topic row, and on a Host that has no Board. While the Bench
 * or the No Topic row is closed over the card, that row has the mark. A card
 * that its Host lists no more leaves no mark.
 */
export function lastOpenedRow(boards: readonly HostBoard[], opened: LastOpened | null): IsLastOpened {
  const sections = opened === null ? undefined : boards.find((board) => board.hostId === opened.hostId)?.sections;
  if (opened === null || sections === undefined) return NO_ROW;
  const isCard = (row: HostScreenRow) => opened.owner.kind === 'topic'
    ? row.kind === 'topic' && row.id === opened.owner.topicId
    : row.kind === 'board-session' && row.name === opened.owner.session;
  const isSession = (row: HostScreenRow) => row.kind === 'session' && row.name === opened.session;
  for (const isIt of [isCard, isSession]) {
    const section = sections.find((each) => each.rows.some(isIt));
    if (section === undefined) continue;
    return (hostId, row) => row.kind === 'bench' || row.kind === 'no-topic'
      ? !row.opened && row.kind === section.id
      : hostId === opened.hostId && isIt(row);
  }
  return NO_ROW;
}

/** What VoiceOver says of a row: the tint alone would tell it nothing. */
export function lastOpenedLabel(label: string, marked: boolean): string {
  return marked ? `${label}, Last opened` : label;
}
