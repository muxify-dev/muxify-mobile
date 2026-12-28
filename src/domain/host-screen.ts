import { lastAnswer, type Listing } from '@/domain/host-listing';
import { hostProblemNotice, tryAgainAction, type ScreenNotice } from '@/domain/screen-notice';
import { timeAgo } from '@/lib/relative-time';
import type { BoardCard, BoardSessionCard } from '@/topics/board-card';
import { openTopics, type Card, type EnvironmentSnapshot, type Mark, type SessionId, type SnapshotSession, type TopicId } from '@/topics/environment';
import type { SortKey } from '@/topics/sort-key';
import { lastSnapshot, listedSessions, topicsUnavailable, type Freshness, type HostTopics } from '@/topics/host-topics';
import type { CardSection, MenuCard } from '@/topics/topic-action';
import { sessionOnHost, type SessionOnHost } from '@/topics/session-action';
import { seededTopic, type TopicDetail } from '@/topics/topic-detail';

/**
 * The two views of the Host Screen, which are the two views of the Mac's
 * Sidebar: the Host's Board, or every running Session.
 */
export type HostScreenTab = 'board' | 'sessions';

/**
 * The tabs the Host Screen shows, in their order. The Host's Config decides,
 * through `sidebar` in the snapshot, so the Mac and the phone show the same
 * views. A Host CLI that does not say shows both. A Host with no Topics to
 * read (no Host CLI, one being updated, or no snapshot yet) shows the Sessions only.
 */
export function hostScreenTabs(topics: HostTopics): readonly [HostScreenTab, ...HostScreenTab[]] {
  const snapshot = lastSnapshot(topics);
  if (snapshot === null || topics.kind === 'updating') return ['sessions'];
  const { sidebar } = snapshot;
  if (sidebar === null || sidebar.topics === sidebar.sessions) return ['board', 'sessions'];
  return sidebar.topics ? ['board'] : ['sessions'];
}

/**
 * The tab a Host draws in a view of Home. The Sessions view lists the Sessions
 * of every Host, also of one whose Mac shows only the Board. The Board view
 * draws the Host's Sessions when it has no Board.
 */
export function tabInView(view: HostScreenTab, tabs: readonly [HostScreenTab, ...HostScreenTab[]]): HostScreenTab {
  return view === 'sessions' ? 'sessions' : tabs[0];
}

/** A running Session of the Host. */
export interface SessionRow {
  kind: 'session';
  name: string;
  windowCount: number | undefined;
  /** The Topic it is in, or "No Topic". Null where the row says nothing about Topics. */
  topicLabel: string | null;
  /** The Host's name, where more than one Host is shown and the row would not say whose Session it is. */
  hostName?: string;
  /** What the Host Server says of it, for its Actions. Undefined where the row offers none, as in Sessions only. */
  onHost?: SessionOnHost;
  /** tmux's last activity time of the Session, which orders the Sessions of all Hosts. Undefined when the Host's snapshot has none. */
  activity?: number;
}

/**
 * What the Host Screen says outside its rows (ADR 0060). Each source has its
 * own key, so the layer times each Wait on its own.
 */
export type HostScreenNotice =
  /** The first question to the Host is in flight, an old list is updating, or the Host CLI install or update runs. */
  | { kind: 'wait'; key: string; text: string; takesLong?: true }
  /**
   * The list on screen, last known to be the Host's `at`, could not be
   * updated, and `message` says why. The list still works, so it is an Event.
   */
  | { kind: 'not-updated'; key: string; at: number; message: string }
  /**
   * The Host answered, and refused. It is a Blocker where the content under it
   * needs the answer (`blocks`), and an Event where the rows still work.
   */
  | { kind: 'refused'; key: string; message: string; blocks: boolean }
  /** The Host could not be used: its Host Problem, the one notice that says so. */
  | { kind: 'host-problem'; title: string; detail: string | null };

/** One row of a Host Screen section. A section with no Session rows has one of the others. */
export type HostScreenRow =
  | SessionRow
  | { kind: 'note'; text: string }
  /** A Topic. Dimmed when it has no live Session, and the screen says so. */
  | {
      kind: 'topic';
      id: TopicId;
      label: string;
      note: string | null;
      mark: Mark | null;
      pinned: boolean;
      /** Where the card sits, which says what its menu offers. */
      section: CardSection;
      dimmed: boolean;
      /** What the Attach can show before its first Topic read. */
      seed: TopicDetail;
      /** The card's place on the scale that every Host shares, from a Host that sends keys. */
      sortKey?: SortKey;
    }
  | BoardSessionRow
  /** The Bench line, as one row that opens to show the cards below it. */
  | { kind: 'bench'; opened: boolean }
  /** A card this phone does not know, drawn as one plain line. */
  | { kind: 'unknown-card'; text: string; sortKey?: SortKey }
  /** The Sessions that are in no Topic, as one row that opens to list them. */
  | { kind: 'no-topic'; count: number; opened: boolean };

/**
 * A Board Session's card: a Session in no Topic, live or Dormant. The card
 * says which: a live one by its tmux id, a Dormant one by its Board Session
 * id, and a Dormant one is dimmed.
 */
export interface BoardSessionRow {
  kind: 'board-session';
  card: BoardSessionCard;
  name: string;
  mark: Mark | null;
  pinned: boolean;
  /** Where the card sits, which says what its menu offers. */
  section: CardSection;
  /** The card's place on the scale that every Host shares, from a Host that sends keys. */
  sortKey?: SortKey;
}

/** A row that is a card a write can name: a Topic or a Board Session. */
export type CardRow = Extract<HostScreenRow, { kind: 'topic' }> | BoardSessionRow;

/** The card of a row, as the writes name it. */
export function cardOf(row: CardRow): BoardCard {
  return row.kind === 'topic' ? { kind: 'topic', id: row.id } : row.card;
}

/** The card of a row as its menu and its swipe see it. */
export function menuCard(row: CardRow): MenuCard {
  return { kind: cardOf(row).kind, section: row.section, mark: row.mark };
}

/** The words a card shows for what it is: a Topic's title, a Board Session's name. */
export function cardTitle(row: CardRow): string {
  return row.kind === 'topic' ? row.label : row.name;
}

/** The card a row is, or null for a row that no write can name. */
export function rowCard(row: HostScreenRow): BoardCard | null {
  return row.kind === 'topic' || row.kind === 'board-session' ? cardOf(row) : null;
}

/** The rows that the user can open in place, by the id the screen holds them under. */
export type OpenableRow = 'no-topic' | 'bench';

export interface HostScreenSection {
  id: 'status' | 'sessions' | 'topics' | 'pinned' | 'unbenched' | 'bench' | 'no-topic';
  /** Null when the section starts with its own named row. */
  title: string | null;
  rows: HostScreenRow[];
}

export interface HostScreenInput {
  tab: HostScreenTab;
  listing: Listing;
  topics: HostTopics;
  /** The rows the user has opened. */
  opened: ReadonlySet<OpenableRow>;
  /** The Host Problem in the words the user reads, or null. */
  problem: { title: string; detail: string | null } | null;
  /** Whether the list on screen is the Host's now. */
  freshness: Freshness;
}

/**
 * The sections of one tab of the Host Screen.
 *
 * The Board tab is the Mac's Board: Pinned, the cards above the Bench line,
 * the Bench row, and the No Topic row. The Sessions tab is the Mac's Sessions
 * view: every running Session in the order the Host lists them, with its Topic
 * under the name, and no Bench.
 *
 * Above them, the status section holds the line that says why a Host has no
 * Topics. It has no title and comes first, so a status row never sits under
 * the title of a list, as Pinned. What happens now to the Host or to the list
 * on show, as "Updating…", is a Screen Notice: see `hostScreenNotices`.
 */
export function hostScreen(input: HostScreenInput): HostScreenSection[] {
  const { status, sections } = tabOf(input);
  return withStatus(status, sections);
}

export function hostScreenNotices(input: HostScreenInput): HostScreenNotice[] {
  const { problem } = input;
  // One notice for the Host Problem, however many reads of the Host met it.
  return [...(problem === null ? [] : [{ kind: 'host-problem', ...problem } as const]), ...tabOf(input).notices];
}

function tabOf({ tab, listing, topics, opened, freshness }: HostScreenInput): TabSections {
  return tab === 'board'
    ? boardSections(topics, { opened, withNoTopic: true, freshness })
    : sessionsList(listing, topics, freshness);
}

/** The rows of one tab: the status rows, and the lists under them. */
interface TabSections {
  status: HostScreenRow[];
  notices: HostScreenNotice[];
  sections: HostScreenSection[];
}

/** The status section first, when it has rows, then each list that has rows. */
function withStatus(status: HostScreenRow[], sections: HostScreenSection[]): HostScreenSection[] {
  return [
    ...(status.length === 0 ? [] : [topicsSection('status', null, status)]),
    ...sections.filter((section) => section.rows.length > 0),
  ];
}

/**
 * Whether the Host Screen has its first answer from the Host.
 *
 * Until then the screen draws none of the Host's rows: the tabs come from the
 * first Topics read, and a screen drawn before it would change its tabs under
 * the user. A later read carries the last answer, so only the first read
 * waits. A refusal counts as an answer, whatever the Topics are doing: a Host
 * that is no longer saved never gets its Topics read.
 */
export function firstReadAnswered({ listing, topics }: Pick<HostScreenInput, 'listing' | 'topics'>): boolean {
  if (listing.phase === 'failed' || listing.phase === 'host-problem') return true;
  if (listing.sessions === undefined) return false;
  return !(topics.kind === 'loading' && topics.last === null);
}

/**
 * The Host's Topics alone, for a list that shows the Host's Sessions itself:
 * every Topic in the sections of the Board, and the notices that say why
 * there are none yet or any. The Bench is open, because nothing opens in place
 * there. A refusal does not block: the list has other tabs that work.
 */
export function topicSections(
  topics: HostTopics,
): { sections: HostScreenSection[]; notices: HostScreenNotice[] } {
  // The Title Sheet has no dimmed rows to keep: a Host Problem leaves it empty.
  if (topics.kind === 'host-problem') return { sections: [], notices: [] };
  const { status, sections, notices } = boardSections(topics, { opened: BENCH_OPENED, withNoTopic: false, freshness: { kind: 'current' } });
  return {
    sections: withStatus(status, sections)
      .map((section) => ({
        ...section,
        title: SECTION_TITLES[section.id],
        rows: section.rows.filter((row) => ABOUT_TOPICS.has(row.kind)),
      }))
      .filter((section) => section.rows.length > 0),
    notices: notices.map((notice) => (notice.kind === 'refused' ? { ...notice, blocks: false } : notice)),
  };
}

const SECTION_TITLES: Record<HostScreenSection['id'], string | null> = {
  status: null,
  sessions: 'Sessions',
  topics: 'Topics',
  pinned: 'Pinned',
  unbenched: 'Unbenched',
  bench: 'Bench',
  'no-topic': 'No Topic',
};

const BENCH_OPENED: ReadonlySet<OpenableRow> = new Set(['bench']);

const ABOUT_TOPICS: ReadonlySet<HostScreenRow['kind']> = new Set(['topic', 'note']);

interface CardsContext {
  opened: ReadonlySet<OpenableRow>;
  /** Whether the list ends with the No Topic row. */
  withNoTopic: boolean;
  freshness: Freshness;
}

/**
 * The Board. Before a snapshot, it is one Board section with a row that
 * stands in for the cards and says why. With the last snapshot's cards on
 * show, a failure or an update of the list or of the Host CLI is a notice
 * over them. A Host Problem keeps the last cards, and says the problem itself.
 */
function boardSections(topics: HostTopics, context: CardsContext): TabSections {
  const last = lastSnapshot(topics);
  // A Host Problem keeps the last cards: Home dims them, and the Host Screen's Blocker locks them.
  if (topics.kind === 'host-problem' && last === null) return { status: [], notices: [], sections: [] };
  const board = (rows: HostScreenRow[], notices: HostScreenNotice[]): TabSections => ({
    status: [],
    notices,
    sections: [topicsSection('topics', 'Board', rows)],
  });
  if (topics.kind === 'absent') return board([{ kind: 'note', text: 'No Topics on this Host' }], []);
  if (topics.kind === 'loading' && last === null) return board([], [{ kind: 'wait', key: 'host-checking-topics', text: 'Checking Topics…' }]);
  const said = freshnessNotices(context.freshness);
  // With no snapshot the Board has nothing to show, so a refusal blocks; with one, its cards still work.
  const { rows, notices } = said.length > 0 ? { rows: [], notices: said } : topicsStatus(topics, last === null);
  if (last === null) return board(rows, notices);
  return { status: rows, notices, sections: cardSections(last, context) };
}

/**
 * The notice that says the list on screen may be old. A failed update says so
 * in place of its refusal: the list it keeps is the reason to say how old it is.
 */
function freshnessNotices(freshness: Freshness): HostScreenNotice[] {
  switch (freshness.kind) {
    case 'updating':
      return [{ kind: 'wait', key: 'host-updating', text: 'Updating…' }];
    case 'not-updated':
      return [{ kind: 'not-updated', key: 'host-not-updated', at: freshness.at, message: freshness.error }];
    case 'current':
    case 'quiet':
      return [];
  }
}

/**
 * Why the Topics are not as the Host has them now: an install or update is a
 * wait, a failure is a refusal, and no Host Server is a note that stays a row.
 */
function topicsStatus(topics: HostTopics, blocks: boolean): { rows: HostScreenRow[]; notices: HostScreenNotice[] } {
  switch (topics.kind) {
    case 'installing':
      return { rows: [], notices: [{ kind: 'wait', key: 'host-cli', text: 'Installing Muxify on this Host…', takesLong: true }] };
    case 'updating':
      return { rows: [], notices: [{ kind: 'wait', key: 'host-cli', text: 'Updating Muxify on this Host…', takesLong: true }] };
    case 'failed':
      return { rows: [], notices: [{ kind: 'refused', key: 'host-refused-topics', message: topics.error, blocks }] };
    case 'unavailable':
      return { rows: [{ kind: 'note', text: topicsUnavailable(topics.host, topics.reason) }], notices: [] };
    case 'absent':
    case 'loading':
    case 'listed':
    case 'host-problem':
      return { rows: [], notices: [] };
  }
}

function topicsSection(
  id: HostScreenSection['id'],
  title: string | null,
  rows: HostScreenRow[],
): HostScreenSection {
  return { id, title, rows };
}

/**
 * The cards in the sections the Mac draws: Pinned, the cards above the Bench
 * line, and then the Bench line as one row that opens the cards below it.
 * Never sorted: the order is
 * the Mac's, and a card the phone moved would not be where the user looks for it
 * on the Mac.
 *
 * Always at least one section, so a failed read has a place for its error.
 */
function cardSections(snapshot: EnvironmentSnapshot, context: CardsContext): HostScreenSection[] {
  const names = new Map<SessionId, string>(
    snapshot.sessions.map((session) => [session.id, session.name]),
  );
  const sessions = new Map(snapshot.sessions.map((session) => [session.id, session]));
  const rows = (cards: Card[], section: CardSection) =>
    cards.map((card) => cardRow(card, { section, names, sessions }));
  const { unpinned } = snapshot;
  const noTopicOpened = context.opened.has('no-topic');
  const benchOpened = context.opened.has('bench');
  const bench: HostScreenRow[] = unpinned.below.length === 0
    ? []
    : [{ kind: 'bench', opened: benchOpened }, ...(benchOpened ? rows(unpinned.below, 'bench') : [])];
  const noTopic = context.withNoTopic ? snapshot.no_topic.flatMap((id) => sessions.get(id) ?? []) : [];
  const sections = [
    topicsSection('pinned', 'Pinned', rows(snapshot.pinned, 'pinned')),
    topicsSection('unbenched', 'Unbenched', rows(unpinned.above, 'unbenched')),
    topicsSection('bench', null, bench),
    topicsSection('no-topic', null, noTopic.length === 0 ? [] : [
      { kind: 'no-topic', count: noTopic.length, opened: noTopicOpened },
      ...(noTopicOpened ? noTopic.map((session) => noTopicRow(snapshot, session)) : []),
    ]),
  ].filter((section) => section.rows.length > 0);
  return sections.length > 0
    ? sections
    : [topicsSection('unbenched', 'Unbenched', [{ kind: 'note', text: 'No Topics yet.' }])];
}

/**
 * Whether `row` is the Session the phone is attached to, so the row offers
 * Disconnect. tmux's id decides when the Attach and the row both have one, so a
 * rename on the Mac keeps the row; else the name does, as on a Host with no
 * Board snapshot, whose rows carry no id.
 */
export function isAttachedRow(row: HostScreenRow, attach: { sessionName: string; sessionId: string | null }): row is SessionRow {
  if (row.kind !== 'session') return false;
  return attach.sessionId !== null && row.onHost !== undefined ? row.onHost.id === attach.sessionId : row.name === attach.sessionName;
}

/** A Session in No Topic on the Board tab, with its Actions: Unbench makes it a Board Session. */
function noTopicRow(snapshot: EnvironmentSnapshot, session: SnapshotSession): SessionRow {
  return { kind: 'session', name: session.name, windowCount: session.windows?.length, topicLabel: null, onHost: sessionOnHost(snapshot, session), activity: session.activity };
}

interface CardRowContext {
  sessions: ReadonlyMap<SessionId, EnvironmentSnapshot['sessions'][number]>;
  section: CardSection;
  names: ReadonlyMap<SessionId, string>;
}

function cardRow(card: Card, context: CardRowContext): HostScreenRow {
  return { ...cardRowOf(card, context), ...(card.sortKey === undefined ? {} : { sortKey: card.sortKey }) } as HostScreenRow;
}

function cardRowOf(card: Card, { section, names, sessions }: CardRowContext): HostScreenRow {
  const pinned = section === 'pinned';
  switch (card.kind) {
    case 'topic':
      return {
        kind: 'topic',
        id: card.topic.id,
        label: card.topic.label,
        note: card.topic.note,
        mark: card.mark,
        pinned,
        section,
        dimmed: card.topic.state !== 'live',
        seed: seededTopic(card, sessions),
      };
    case 'session': {
      const name = names.get(card.sessions[0]);
      return name === undefined
        ? { kind: 'unknown-card', text: card.sessions[0] }
        : { kind: 'board-session', card: { kind: 'live-session', session: card.sessions[0] }, name, mark: card.mark, pinned, section };
    }
    case 'dormant_session':
      return { kind: 'board-session', card: { kind: 'dormant-session', id: card.id }, name: card.name, mark: null, pinned, section };
    case 'unknown': {
      const sessions = card.sessions.flatMap((id) => names.get(id) ?? []);
      return { kind: 'unknown-card', text: sessions.length > 0 ? sessions.join(', ') : card.sourceKind };
    }
  }
}

export const NO_SESSIONS_NOTE = 'No Sessions on this Host.';

/**
 * The Sessions tab: every running Session in the order the Host lists them,
 * which is the order the Mac's Sessions view shows. A Host with Topics says
 * which Topic each Session is in. A row above them says why the Host has no
 * Board tab. A status row says when the Host CLI is being installed or
 * updated, or failed.
 */
function sessionsList(listing: Listing, topics: HostTopics, freshness: Freshness): TabSections {
  const running = runningSessions(listing, topics);
  const shown = running ?? keptSessions(listing, topics);
  const rows: HostScreenRow[] = shown === undefined
    ? []
    : shown.length === 0
      ? [{ kind: 'note', text: NO_SESSIONS_NOTE }]
      : shown.map((session) => ({
        kind: 'session',
        name: session.name,
        windowCount: session.windowCount,
        topicLabel: session.topicLabel === undefined ? null : session.topicLabel ?? 'No Topic',
        ...(session.onHost === undefined ? {} : { onHost: session.onHost }),
        ...(session.activity === undefined ? {} : { activity: session.activity }),
      }));
  // A refusal or a Host Problem keeps the old Sessions and says so itself, so only an update on its way adds a notice.
  const updating = freshness.kind === 'updating' && running !== undefined ? freshnessNotices(freshness) : [];
  const topicsSaid = hostScreenTabs(topics).includes('board') ? { rows: [], notices: [] } : topicsStatus(topics, false);
  // A Host with no Host Server keeps its line above the Sessions: it says why
  // there is no Board tab, and does not pass. The Host CLI's install, update or
  // failure is a notice.
  return {
    status: [],
    // A refused Listing and refused Topics are one fault, said once.
    notices: running === undefined && listing.phase === 'failed'
      ? unansweredNotices(listing)
      : [...updating, ...topicsSaid.notices, ...(running === undefined ? unansweredNotices(listing) : [])],
    sections: [{ id: 'sessions', title: null, rows: [...topicsSaid.rows, ...rows] }],
  };
}

/** A running Session of the Listing, joined with what the Host's Topics say of it. */
export interface RunningSession {
  name: string;
  windowCount: number | undefined;
  /** The label of its Topic, or null for a Session in no Topic. Undefined when the Host has not said. */
  topicLabel: string | null | undefined;
  /** Its id and where it is, from the Host Server's snapshot. Undefined when the Host has not said. */
  onHost?: SessionOnHost;
  /** tmux's last activity time, from the Host Server's snapshot. Undefined when the Host has not said. */
  activity?: number;
}

/**
 * The Sessions of the last snapshot, for a Listing that failed or met a Host
 * Problem: the rows stay, and the screen says why they may be old. Undefined
 * where there is no snapshot to keep.
 */
function keptSessions(listing: Listing, topics: HostTopics): RunningSession[] | undefined {
  if (listing.phase !== 'failed' && listing.phase !== 'host-problem') return undefined;
  const snapshot = lastSnapshot(topics);
  return snapshot === null ? undefined : runningSessions({ phase: 'read', sessions: listedSessions(snapshot) }, topics);
}

/** The Host's Sessions in the order the Host lists them, or undefined while the Host has no answer. */
export function runningSessions(listing: Listing, topics: HostTopics): RunningSession[] | undefined {
  const snapshot = lastSnapshot(topics);
  const bySession = new Map(snapshot?.sessions.map((session) => [session.name, session]));
  const labels = new Map(snapshot === null ? [] : openTopics(snapshot).map((topic) => [topic.id, topic.label]));
  return lastAnswer(listing)?.map((live) => {
    const known = bySession.get(live.name);
    return {
      name: live.name,
      windowCount: live.windowCount ?? known?.windows?.length,
      topicLabel: known === undefined ? undefined : known.topic === null ? null : labels.get(known.topic),
      ...(known === undefined || snapshot === null ? {} : { onHost: sessionOnHost(snapshot, known), activity: known.activity }),
    };
  });
}

/**
 * What stands in for the Host's Sessions while it has no answer: the first
 * question is still in flight, or the Host refused it. A later question is
 * answered from what is already on screen while it is in flight, so it has
 * nothing to show. A Host that could not be asked has its Host Problem.
 */
function unansweredNotices(listing: Listing): HostScreenNotice[] {
  switch (listing.phase) {
    case 'failed':
      return [{ kind: 'refused', key: 'host-refused-listing', message: listing.message, blocks: true }];
    case 'host-problem':
      return [];
    case 'reading':
    case 'read':
      return [{ kind: 'wait', key: 'host-checking-sessions', text: 'Checking Sessions…' }];
  }
}

/**
 * A notice of the Host Screen as a candidate: a wait is a Wait, the Host
 * Problem is a Blocker with the one Try again of the screen, and a refusal is
 * a Blocker where the rows need the answer and else an Event, which
 * `closing` times and closes. A list that could not be updated still works,
 * so it is an Event that says how old the list is at `now`.
 */
export function hostScreenNotice(
  notice: HostScreenNotice,
  { retrying, onRetry, closing, now }: {
    retrying: boolean;
    onRetry: () => void;
    closing: { at: number; onClose: () => void };
    now: number;
  },
): ScreenNotice {
  switch (notice.kind) {
    case 'wait':
      return { kind: 'wait', key: notice.key, title: notice.text, ...(notice.takesLong ? { takesLong: true } : {}) };
    case 'not-updated':
      return {
        kind: 'event',
        key: notice.key,
        title: `Not updated · ${timeAgo(new Date(notice.at), new Date(now))}`,
        reason: notice.message,
        at: closing.at,
        close: { by: 'x', onClose: closing.onClose, actions: [tryAgainAction(onRetry, retrying)] },
      };
    case 'refused':
      if (notice.blocks) return hostProblemNotice({ key: notice.key, title: notice.message, reason: null, retrying, onRetry });
      return {
        kind: 'event',
        key: notice.key,
        title: notice.message,
        at: closing.at,
        close: { by: 'x', onClose: closing.onClose, actions: [tryAgainAction(onRetry, retrying)] },
      };
    case 'host-problem':
      return hostProblemNotice({ key: 'host-problem', title: notice.title, reason: notice.detail, retrying, onRetry });
  }
}
