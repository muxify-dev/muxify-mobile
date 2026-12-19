import { NO_SESSIONS_NOTE, rowCard, type HostScreenRow, type HostScreenSection, type OpenableRow } from '@/domain/host-screen';
import { arrange, type FrozenOrder, type SessionEntry } from '@/domain/session-order';
import { cardKey } from '@/topics/board-card';
import { compareKeys, type SortKey } from '@/topics/sort-key';

/**
 * What one Host gives to Home's one list of the Board (ADR 0082): the sections
 * that `hostScreen` builds for it with the Bench and No Topic rows opened, and
 * whether its cards carry keys. The list opens and closes those rows itself,
 * for all Hosts at once.
 */
export interface HostBoard {
  hostId: string;
  /** The Host's name, which heads the rows of a Host that has no Board. */
  name: string;
  /** The tab that `hostScreen` drew for the Host: a Host with no Topics to read draws its Sessions. */
  tab: 'board' | 'sessions';
  sections: HostScreenSection[];
  /** Whether the Host sent the key of every card (`sortKeyed`): its cards then sort among the cards of other Hosts. */
  keyed: boolean;
  /** The Host's Bench line key, which bounds where a card of the Host can be put. */
  lineKey?: SortKey;
}

/** One row of the list, with the Host it belongs to (none for the one Bench row) and its place in its section of that Host. */
export interface ListedRow {
  hostId: string | null;
  row: HostScreenRow;
  /** The row's index in the Host's own section: a stable id for a row that has none. */
  index: number;
}

export interface OneListSection {
  id: 'status' | 'pinned' | 'unbenched' | 'bench' | 'no-topic' | 'sessions';
  /** Null when the section starts with its own named row. */
  title: string | null;
  rows: ListedRow[];
}

const GROUP_TITLES = { pinned: 'Pinned', unbenched: 'Unbenched' } as const;

type CardListed = ListedRow & { hostId: string; row: Extract<HostScreenRow, { kind: 'topic' | 'board-session' | 'unknown-card' }> };

const isCard = (listed: ListedRow): listed is CardListed =>
  listed.hostId !== null && (listed.row.kind === 'topic' || listed.row.kind === 'board-session' || listed.row.kind === 'unknown-card');

const keyOf = (listed: CardListed): SortKey | undefined => listed.row.sortKey;

/**
 * Home's one list of the Board: the Pinned cards of every Host, then the cards
 * above each Host's Bench line, then one Bench row with the benched cards of
 * every Host behind it, then one No Topic row. Each group sorts by the cards'
 * keys, which every Host keeps on one scale; a tie goes to the Host id, then
 * to the card's id. A Host with no keys is one block at the end of each group,
 * in its own order, and so is a Host that has no keys yet. The Hosts come in
 * the order of `boards`, which is the order of Settings.
 *
 * A Host that has no Board lists its Sessions under its name. A Host that
 * cannot say why it has no Topics gives its note first. The Sessions of the open
 * No Topic row are one list of all Hosts, in the order `noTopicOrder` keeps
 * (ADR 0085).
 */
export function oneList(boards: readonly HostBoard[], opened: ReadonlySet<OpenableRow>, noTopicOrder: FrozenOrder | null = null): OneListSection[] {
  const listed = (board: HostBoard, section: HostScreenSection['id'], keep: (row: HostScreenRow) => boolean = () => true): ListedRow[] =>
    board.sections
      .filter((each) => each.id === section)
      .flatMap((each) => each.rows.flatMap((row, index) => (keep(row) ? [{ hostId: board.hostId, row, index }] : [])));
  const boardsWithTopics = boards.filter((board) => board.tab === 'board');
  const group = (section: HostScreenSection['id'][]) => ordered(boardsWithTopics, (board) => section.flatMap((id) => listed(board, id, isCardRow)));

  const pinned = group(['pinned']);
  const unbenched = group(['unbenched']);
  const benched = group(['bench']);
  const noTopic = boardsWithTopics.flatMap((board) => listed(board, 'no-topic'));
  const noTopicCount = noTopic.reduce((sum, { row }) => sum + (row.kind === 'no-topic' ? row.count : 0), 0);
  const noTopicSessions = arranged(sessionItems(boards, boardsWithTopics, 'no-topic'), noTopicOrder);
  const notes = boards.flatMap((board) => listed(board, 'status', (row) => row.kind === 'note'));
  const sessionHosts = boards.filter((board) => board.tab === 'sessions');

  const benchRow: ListedRow[] = benched.length === 0 ? [] : [
    { hostId: null, row: { kind: 'bench', opened: opened.has('bench') }, index: 0 },
    ...(opened.has('bench') ? benched : []),
  ];
  const noTopicRows: ListedRow[] = noTopicCount === 0 ? [] : [
    { hostId: null, row: { kind: 'no-topic', count: noTopicCount, opened: opened.has('no-topic') }, index: 0 },
    ...(opened.has('no-topic') ? noTopicSessions : []),
  ];
  const all: OneListSection[] = [
    { id: 'status', title: null, rows: notes },
    { id: 'pinned', title: GROUP_TITLES.pinned, rows: pinned },
    { id: 'unbenched', title: GROUP_TITLES.unbenched, rows: unbenched },
    { id: 'bench', title: null, rows: benchRow },
    { id: 'no-topic', title: null, rows: noTopicRows },
    ...sessionHosts.map((board): OneListSection => ({
      id: 'sessions',
      title: board.name,
      rows: board.sections.filter((each) => each.id === 'sessions').flatMap((each) => each.rows.map((row, index) => ({ hostId: board.hostId, row, index }))),
    })),
  ];
  const sections = all.filter((section) => section.rows.length > 0);

  const answered = boardsWithTopics.some((board) => board.sections.some((section) => section.rows.length > 0));
  return sections.length > 0 || !answered
    ? sections
    : [{ id: 'unbenched', title: GROUP_TITLES.unbenched, rows: [{ hostId: null, row: { kind: 'note', text: 'No Topics yet.' }, index: 0 }] }];
}

interface SessionItem {
  listed: ListedRow;
  entry: SessionEntry;
}

/**
 * The Sessions of `section` of each Host in `shown`, as rows with the entry
 * that orders them. A Session names its Host when more than one Host (of `all`)
 * is on, so two Hosts' `main` Sessions differ.
 */
function sessionItems(all: readonly HostBoard[], shown: readonly HostBoard[], section: 'sessions' | 'no-topic'): SessionItem[] {
  return shown.flatMap((board, hostRank) => {
    let position = 0;
    return board.sections
      .filter((each) => each.id === section)
      .flatMap((each) => each.rows.flatMap((row, index): SessionItem[] => {
        if (row.kind !== 'session') return [];
        const named = all.length > 1 ? { ...row, hostName: board.name } : row;
        const entry: SessionEntry = { key: `${board.hostId}\u0000${row.onHost?.id ?? row.name}`, hostId: board.hostId, hostRank, position: position++, name: row.name, activity: row.activity };
        return [{ listed: { hostId: board.hostId, row: named, index }, entry }];
      }));
  });
}

const arranged = (items: readonly SessionItem[], order: FrozenOrder | null): ListedRow[] => {
  const byKey = new Map(items.map((item) => [item.entry.key, item.listed]));
  return arrange(order, items.map((item) => item.entry)).map((entry) => byKey.get(entry.key)!);
};

/** The Sessions of the open No Topic row, which `noTopicOrder` of `oneList` orders. */
export const noTopicEntries = (boards: readonly HostBoard[]): SessionEntry[] =>
  sessionItems(boards, boards.filter((board) => board.tab === 'board'), 'no-topic').map((item) => item.entry);

/** The Hosts that have answered with Sessions to show: a Host whose Sessions view is off is not among them. */
const sessionBoards = (boards: readonly HostBoard[]) => boards.filter((board) => board.tab === 'sessions');

/** The Sessions of every Host that shows them in the Sessions view, which `sessionsList` orders. */
export const sessionEntries = (boards: readonly HostBoard[]): SessionEntry[] =>
  sessionItems(boards, sessionBoards(boards), 'sessions').map((item) => item.entry);

/**
 * Home's Sessions view as one list (ADR 0085): the notes that say why a Host has
 * no Board, then the Sessions of every Host that shows them, in the order
 * `order` keeps. A Host whose Sessions view is off shows none. When every
 * answered Host runs no Session, one note says so.
 */
export function sessionsList(boards: readonly HostBoard[], order: FrozenOrder | null): OneListSection[] {
  const hosts = sessionBoards(boards);
  const notes = hosts.flatMap((board) => board.sections
    .filter((each) => each.id === 'sessions')
    .flatMap((each) => each.rows.flatMap((row, index) => (row.kind === 'note' && row.text !== NO_SESSIONS_NOTE ? [{ hostId: board.hostId, row, index }] : []))));
  const sessions = arranged(sessionItems(boards, hosts, 'sessions'), order);
  const answered = hosts.some((board) => board.sections.length > 0);
  const none: ListedRow[] = sessions.length === 0 && answered && notes.length === 0
    ? [{ hostId: null, row: { kind: 'note', text: 'No Sessions.' }, index: 0 }]
    : [];
  const all: OneListSection[] = [
    { id: 'status', title: null, rows: notes },
    { id: 'sessions', title: null, rows: [...sessions, ...none] },
  ];
  return all.filter((section) => section.rows.length > 0);
}

const isCardRow = (row: HostScreenRow) => row.kind === 'topic' || row.kind === 'board-session' || row.kind === 'unknown-card';

function ordered(boards: readonly HostBoard[], cardsOf: (board: HostBoard) => ListedRow[]): ListedRow[] {
  const keyed = boards.filter((board) => board.keyed).flatMap(cardsOf).filter(isCard);
  const blocks = boards.filter((board) => !board.keyed).flatMap(cardsOf);
  return [...keyed.sort(compareListed), ...blocks];
}

function compareListed(left: CardListed, right: CardListed): number {
  const byKey = compareKeys(keyOf(left) ?? '', keyOf(right) ?? '');
  if (byKey !== 0) return byKey;
  if (left.hostId !== right.hostId) return left.hostId < right.hostId ? -1 : 1;
  const byCard = compareText(cardId(left), cardId(right));
  return byCard !== 0 ? byCard : left.index - right.index;
}

function cardId(listed: CardListed): string {
  const card = rowCard(listed.row);
  return card === null ? '' : cardKey(card);
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
