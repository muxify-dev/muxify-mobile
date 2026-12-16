import type { SFSymbol } from 'expo-symbols';

import type { BoardCard } from './board-card';
import type { EnvironmentSnapshot, Mark, SessionId, TopicId } from './environment';

/**
 * The orders in the long-press menu of a Topic row. Each is one command that
 * the Mac's rules decide: the phone sends it, the Host Server pushes the
 * Listing that shows the result, and the phone never works out where a card
 * lands.
 *
 * Mark as Read and Mark as Unread act on what `READ_SCOPES` names for the
 * card.
 *
 * Settle and Forget close the Topic with the Sessions the Host offers: each
 * kept with no Topic, or each stopped. Its Worktrees stay.
 */
export type TopicAction =
  | 'mark-read'
  | 'mark-unread'
  | 'bench'
  | 'unbench'
  | 'pin'
  | 'unpin'
  | 'settle'
  | 'settle-stopping-sessions'
  | 'forget'
  | 'forget-stopping-sessions';

/** The orders any card can take. Settle and Forget close a Topic, so they take a Topic alone. */
export type CardAction = Exclude<TopicAction, 'settle' | 'settle-stopping-sessions' | 'forget' | 'forget-stopping-sessions'>;

/** The Mac's words for each action. */
export const TOPIC_ACTION_LABEL: Record<TopicAction, string> = {
  'mark-read': 'Mark as Read',
  'mark-unread': 'Mark as Unread',
  bench: 'Bench',
  unbench: 'Unbench',
  pin: 'Pin',
  unpin: 'Unpin',
  settle: 'Settle',
  'settle-stopping-sessions': 'Settle and Stop Sessions',
  forget: 'Forget',
  'forget-stopping-sessions': 'Forget and Stop Sessions',
};

/** SF Symbol of each action in the menu. */
export const TOPIC_ACTION_ICON: Record<TopicAction, SFSymbol> = {
  'mark-read': 'envelope.open',
  'mark-unread': 'circle.fill',
  bench: 'tray.and.arrow.down',
  unbench: 'tray.and.arrow.up',
  pin: 'pin',
  unpin: 'pin.slash',
  settle: 'checkmark.circle',
  'settle-stopping-sessions': 'stop.circle',
  forget: 'trash',
  'forget-stopping-sessions': 'stop.circle',
};

/**
 * The confirm alert of Settle… and Forget… in a card's menu: the order that
 * keeps the Topic's Sessions running and the one that stops them. Either way
 * the Worktrees stay.
 */
export function closeAlert(close: 'settle' | 'forget', topic: string): {
  title: string;
  message: string;
  keep: Extract<TopicAction, 'settle' | 'forget'>;
  stop: Extract<TopicAction, 'settle-stopping-sessions' | 'forget-stopping-sessions'>;
} {
  return close === 'settle'
    ? {
        title: `Settle ${topic}?`,
        message: 'Settle keeps its Sessions running. Its Worktrees stay in both cases.',
        keep: 'settle',
        stop: 'settle-stopping-sessions',
      }
    : {
        title: `Forget ${topic}?`,
        message: 'Forget removes the Topic for good and keeps its Sessions running. Its Worktrees stay in both cases.',
        keep: 'forget',
        stop: 'forget-stopping-sessions',
      };
}

/** The section of the Host Screen that a card sits in. */
export type CardSection = 'pinned' | 'unbenched' | 'bench';

export type ReadScope = 'topic' | 'topic_mark' | 'session';

export type ReadAction = Extract<CardAction, 'mark-read' | 'mark-unread'>;

/** The kinds of card that have something to read. A Dormant Board Session has no Agents. */
export type ReadableKind = Exclude<BoardCard['kind'], 'dormant-session'>;

export function isReadable(kind: BoardCard['kind']): kind is ReadableKind {
  return kind !== 'dormant-session';
}

/**
 * What Mark as Read and Mark as Unread act on for each kind of card, as the
 * scope of `mark_read` that targets it. Read on a Topic reads the whole Topic,
 * as the Mac's Mark Read does: the Topic mark and the Unread mark of each
 * Agent in its Sessions. Unread on a Topic changes its Topic mark only. A live
 * Board Session has no mark of its own, so both act on the Agents of its
 * Session: Unread makes each Agent that is not working Unread.
 */
export const READ_SCOPES: Record<ReadableKind, Record<ReadAction, ReadScope>> = {
  topic: { 'mark-read': 'topic', 'mark-unread': 'topic_mark' },
  'live-session': { 'mark-read': 'session', 'mark-unread': 'session' },
};

/** A card as its menu and its swipe see it. */
export interface MenuCard {
  kind: BoardCard['kind'];
  section: CardSection;
  mark: Mark | null;
}

/**
 * The Bench item of a card's menu, as the Mac's `WorkspaceStore.canBench`
 * says: Unbench on a Benched card, Bench on a card above the Bench line, and
 * none on a Pinned card.
 */
export function benchAction(card: Pick<MenuCard, 'section'>): Extract<CardAction, 'bench' | 'unbench'> | null {
  switch (card.section) {
    case 'pinned':
      return null;
    case 'unbenched':
      return 'bench';
    case 'bench':
      return 'unbench';
  }
}

/** The Pin item of a card's menu: Unpin on a Pinned card, Pin on any other, as the Mac's `pinButton` does. */
export function pinAction(card: Pick<MenuCard, 'section'>): Extract<CardAction, 'pin' | 'unpin'> {
  return card.section === 'pinned' ? 'unpin' : 'pin';
}

/**
 * The Mark item of a card's menu: Read as `readAction` says, and Unread on
 * every other card with something to read, a working or blocked one included.
 * Marking a working card Unread sets its own Unread, which shows when the
 * Agent stops. A card with nothing to read has none.
 */
export function menuReadAction(card: Pick<MenuCard, 'kind' | 'mark'>): ReadAction | null {
  if (!isReadable(card.kind)) return null;
  return readAction(card) ?? 'mark-unread';
}

/**
 * Read on a card whose mark Mark as Read clears: Unread, and a done or failed
 * Agent, which shows only while Unread. Unread on a card with no mark. Neither
 * on a working or blocked Agent: reading does not change those marks. Neither
 * on a card with nothing to read. The menu widens it with `menuReadAction`.
 */
export function readAction(card: Pick<MenuCard, 'kind' | 'mark'>): ReadAction | null {
  if (!isReadable(card.kind)) return null;
  switch (card.mark) {
    case 'unread':
    case 'done':
    case 'failed':
      return 'mark-read';
    case null:
      return 'mark-unread';
    case 'working':
    case 'blocked':
      return null;
  }
}

/**
 * The card of a Topic as its menu sees it, from a snapshot: its section and
 * its mark. Null for a Topic that is not on the Board, such as one that
 * closed.
 */
export function topicMenuCard(snapshot: Pick<EnvironmentSnapshot, 'pinned' | 'unpinned'>, id: TopicId): MenuCard | null {
  const found = findCard(snapshot, (card) => card.kind === 'topic' && card.topic.id === id);
  return found === null ? null : { kind: 'topic', ...found };
}

/**
 * The card of a live Board Session as its menu sees it, from a snapshot. Null
 * for a Session with no card, such as one in a Topic or in No Topic.
 */
export function sessionMenuCard(snapshot: Pick<EnvironmentSnapshot, 'pinned' | 'unpinned'>, id: SessionId): MenuCard | null {
  const found = findCard(snapshot, (card) => card.kind === 'session' && card.sessions[0] === id);
  return found === null ? null : { kind: 'live-session', ...found };
}

function findCard(
  snapshot: Pick<EnvironmentSnapshot, 'pinned' | 'unpinned'>,
  matches: (card: EnvironmentSnapshot['pinned'][number]) => boolean,
): Pick<MenuCard, 'section' | 'mark'> | null {
  const sections: [CardSection, EnvironmentSnapshot['pinned']][] = [
    ['pinned', snapshot.pinned],
    ['unbenched', snapshot.unpinned.above],
    ['bench', snapshot.unpinned.below],
  ];
  for (const [section, cards] of sections) {
    const card = cards.find(matches);
    if (card !== undefined && card.kind !== 'dormant_session') return { section, mark: card.mark };
  }
  return null;
}
