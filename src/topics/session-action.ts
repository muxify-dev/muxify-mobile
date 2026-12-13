import type { SFSymbol } from 'expo-symbols';

import type { EnvironmentSnapshot, SessionId, SnapshotSession } from './environment';
import { TOPIC_ACTION_ICON, TOPIC_ACTION_LABEL, type CardSection } from './topic-action';

/** The Actions of a Session's menu. */
export type SessionAction = 'rename-session' | 'move-to-topic' | 'remove-from-topic' | 'unbench' | 'bench' | 'kill-session';

/** The Actions of a Window's menu. */
export type WindowAction = 'rename-window' | 'close-window';

/** A Session a Session Action names: by tmux's id on the Host, and by the name the user sees. */
export interface NamedSession {
  id: SessionId;
  name: string;
}

/**
 * Where a Session is on the Host, as its menu needs it: in a Topic, in No
 * Topic with no card, or a Board Session in the section of its card. A Board
 * Session is never on the Bench: Bench takes its card off the Board.
 */
export type SessionPlace = 'topic' | 'no-card' | Exclude<CardSection, 'bench'>;

/** What the Host Server says of a Session, which its Actions need. */
export interface SessionOnHost {
  id: SessionId;
  place: SessionPlace;
}

/** Where the snapshot puts the Session: the section of its Board Session card, else in its Topic or in No Topic. */
export function sessionOnHost(snapshot: EnvironmentSnapshot, session: Pick<SnapshotSession, 'id' | 'topic'>): SessionOnHost {
  const carded = (cards: EnvironmentSnapshot['pinned']) => cards.some((card) => card.kind === 'session' && card.sessions[0] === session.id);
  const place: SessionPlace = session.topic !== null
    ? 'topic'
    : carded(snapshot.pinned) ? 'pinned'
      : carded(snapshot.unpinned.above) ? 'unbenched'
        : 'no-card';
  return { id: session.id, place };
}

/**
 * The Action that takes a Session to or from its place: Remove from Topic in
 * a Topic, Unbench with no card, Bench for a card above the Bench line. A Pinned card has none: the user Unpins it first, as
 * the Mac's Board card and palette offer no Bench on it.
 */
const PLACE_ACTION: Record<SessionPlace, SessionAction[]> = {
  topic: ['remove-from-topic'],
  'no-card': ['unbench'],
  unbenched: ['bench'],
  pinned: [],
};

/**
 * The Actions of a Session's own menu, in the groups of a Board card's menu:
 * edit, place, end. A group with no Action is left out.
 */
export function sessionActionGroups(session: SessionOnHost): SessionAction[][] {
  return [['rename-session', 'move-to-topic'], PLACE_ACTION[session.place], ['kill-session']]
    .filter((group): group is SessionAction[] => group.length > 0);
}

/** The Actions of a Session's own menu, in one list. */
export function sessionActions(session: SessionOnHost): SessionAction[] {
  return sessionActionGroups(session).flat();
}

/**
 * The Session Actions of a Board Session's card. The card's own Board items
 * Pin, Bench and Unbench it, so these leave out the place.
 */
export const CARD_SESSION_ACTIONS: readonly SessionAction[] = ['rename-session', 'move-to-topic', 'kill-session'];

export const WINDOW_ACTIONS: readonly WindowAction[] = ['rename-window', 'close-window'];

/**
 * The menu item of each Action. The label has an ellipsis where a sheet or a
 * confirm comes first, and an Action that ends something is destructive.
 */
export const MENU_ITEM: Record<SessionAction | WindowAction, { label: string; icon: SFSymbol; destructive: boolean }> = {
  'rename-session': { label: 'Rename Session…', icon: 'pencil', destructive: false },
  'move-to-topic': { label: 'Move to Topic…', icon: 'rectangle.stack.badge.plus', destructive: false },
  'remove-from-topic': { label: 'Remove from Topic', icon: 'minus.circle', destructive: false },
  unbench: { label: TOPIC_ACTION_LABEL.unbench, icon: TOPIC_ACTION_ICON.unbench, destructive: false },
  bench: { label: TOPIC_ACTION_LABEL.bench, icon: TOPIC_ACTION_ICON.bench, destructive: false },
  'kill-session': { label: 'Kill Session…', icon: 'stop.circle', destructive: true },
  'rename-window': { label: 'Rename Window…', icon: 'pencil', destructive: false },
  'close-window': { label: 'Close Window…', icon: 'xmark.circle', destructive: true },
};
