/**
 * What the Host Server pushes about a Host in its `snapshot` subscription, as
 * the phone holds it. It has the layout of `muxify environment show --json`.
 *
 * The JSON has no version field, so this file is the one place that decides
 * what a shape means. Every array keeps the order it came in: the order is the
 * Host's Board order. Only Home's one list sorts cards across Hosts, by the
 * keys that a Host sends (`sortKey`), and a Host without keys stays a block in its own order.
 */

import { parsePushedTabs, type BrowserTabs } from '@/browser/tabs';

import { array, number, object, string } from './json-shape';
import { parseSortKey, type SortKey } from './sort-key';

export type SessionId = string & { readonly __brand: 'SessionId' };
export type TopicId = string & { readonly __brand: 'TopicId' };
/** The id of a Board Session's row in the Host's state database. Only a Dormant card carries it. */
export type BoardSessionId = string & { readonly __brand: 'BoardSessionId' };

export type Mark = 'blocked' | 'failed' | 'unread' | 'done' | 'working';

/** `dormant` and `empty` are the two states with no live Session. */
export type TopicState = 'live' | 'dormant' | 'empty';

export interface TopicSummary {
  id: TopicId;
  label: string;
  note: string | null;
  state: TopicState;
}

/**
 * A card on the Board. `sortKey` is its place on the scale that every Host
 * shares: only a Host that declared `sort-keys` sends it (see `sortKeyed`).
 */
export type Card = (
  | { kind: 'topic'; mark: Mark | null; sessions: SessionId[]; topic: TopicSummary }
  /** A live Board Session: a Session in no Topic with its own card, named only by its tmux id. */
  | { kind: 'session'; mark: Mark | null; sessions: [SessionId] }
  /** A Dormant Board Session: its card stays after a tmux restart, named only by its Board Session id. */
  | { kind: 'dormant_session'; id: BoardSessionId; name: string }
  /** A kind this phone does not know. Drawn as a plain row, never a failure. */
  | { kind: 'unknown'; sourceKind: string; mark: Mark | null; sessions: SessionId[] }
) & { sortKey?: SortKey };

/**
 * The cards that are not Pinned, in the Board's order, cut by the Bench line:
 * the cards above it show, and the cards below it are the Bench.
 */
export interface Unpinned {
  above: Card[];
  below: Card[];
  /** The Bench line's place on the shared scale, from a Host that sends keys and has a line. */
  lineKey?: SortKey;
}

/**
 * A Host CLI that answers with a layout this phone no longer reads: the flat
 * `list` of a desktop Muxify from before In Play, or the `in_play` form from
 * before the Bench line. The Host needs the Host CLI update, so it is not a
 * malformed answer.
 */
export class HostCliTooOld extends Error {
  constructor() {
    super('The Host CLI answers with the flat Topics list.');
  }
}

/**
 * Where an Agent stands in a Pane, in the desktop's words: `starting` is an
 * Agent whose process runs there and has not reported yet (Agent Start),
 * `running` is one that has.
 */
export type AgentPhase = 'starting' | 'running';

/** The Agent that the Host names in one Pane of a Window. A Pane with no Agent has no item. */
export interface PaneAgent {
  pane: string;
  /** The Agent's kind, the key of its name in `agentName`. */
  kind: string;
  phase: AgentPhase;
  /** Null until the Agent has a conversation: a starting Agent, or a Codex that waits for its first prompt. */
  conversation: string | null;
  /** When the Host first saw the Agent, in seconds since 1970 on the Host's clock; null when it cannot say. */
  since: number | null;
}

export interface SnapshotWindow {
  id: string;
  index: number;
  name: string;
  active: boolean;
  mark: Mark | null;
  browserTabs: BrowserTabs;
  /** The Window's Panes with an Agent. Null from a Host older than the key: it says nothing about Agents here. */
  agents: PaneAgent[] | null;
}

export interface SnapshotSession {
  id: SessionId;
  name: string;
  activity: number;
  mark: Mark | null;
  topic: TopicId | null;
  windows: SnapshotWindow[] | null;
}

/** Which views the Mac's Sidebar shows, from the Config keys `sidebar.topics` and `sidebar.sessions`. */
export interface Sidebar {
  topics: boolean;
  sessions: boolean;
}

export interface EnvironmentSnapshot {
  /** Null from a Host CLI that does not say, which shows both views. */
  sidebar: Sidebar | null;
  sessions: SnapshotSession[];
  pinned: Card[];
  unpinned: Unpinned;
  no_topic: SessionId[];
}

/** Every card on the Board, in the Mac's order. */
export function boardCards({ pinned, unpinned }: EnvironmentSnapshot): Card[] {
  return [...pinned, ...unpinned.above, ...unpinned.below];
}

/**
 * Whether the Host sent the place of every card on its Board, so the card can
 * go in one list with the cards of other Hosts. A Host that did not declare
 * `sort-keys` sends none, and a Board with no card has nothing to place.
 */
export function sortKeyed(snapshot: EnvironmentSnapshot): boolean {
  const cards = boardCards(snapshot);
  return cards.length > 0 && cards.every((card) => card.sortKey !== undefined);
}

/** The open Topics, in Board order. */
export function openTopics(snapshot: EnvironmentSnapshot): TopicSummary[] {
  return boardCards(snapshot).flatMap((card) => (card.kind === 'topic' ? [card.topic] : []));
}

/**
 * The name of each Session the Host has: live, or a Board Session that the
 * Board lists as Dormant, whose card opens it again by that name.
 */
export function sessionNamesHad(snapshot: EnvironmentSnapshot): Set<string> {
  const dormant = boardCards(snapshot).flatMap((card) => (card.kind === 'dormant_session' ? [card.name] : []));
  return new Set([...snapshot.sessions.map((session) => session.name), ...dormant]);
}

/**
 * The id of each Window the Host has, or null when the snapshot cannot say.
 * A live Session with no `windows` key, from a Host CLI that does not send
 * Windows, leaves its Windows unknown, so a Window absent from the answer
 * would not be proof that it is gone.
 */
export function windowIdsHad(snapshot: EnvironmentSnapshot): Set<string> | null {
  const windows = new Set<string>();
  for (const session of snapshot.sessions) {
    if (session.windows === null) return null;
    for (const window of session.windows) windows.add(window.id);
  }
  return windows;
}

/** Whether the Board has the Topic. */
export function hasTopic(snapshot: EnvironmentSnapshot, id: TopicId): boolean {
  return openTopics(snapshot).some((topic) => topic.id === id);
}

/**
 * Parses the answer once, at the boundary, so nothing past it checks a shape.
 *
 * Throws with the path of the first thing that is wrong, and `HostCliTooOld`
 * for the one answer that is not wrong but old. Three things never
 * throw, because a newer desktop Muxify may send them: a card `kind` this
 * phone does not know becomes an `unknown` card, a `mark` it does not know
 * becomes no mark. A Topic
 * `state` it does not know becomes `live`: that draws the card undimmed and
 * says nothing about Sessions, where `dormant` would claim "No live Sessions" about a Topic the phone cannot describe.
 */
export function parseEnvironment(json: unknown): EnvironmentSnapshot {
  const root = object(json, 'environment');
  const unpinned = object(root.unpinned, 'unpinned');
  return {
    sidebar: parseSidebar(root.sidebar),
    sessions: array(root.sessions, 'sessions').map((session, index) => {
      const at = `sessions[${index}]`;
      const entry = object(session, at);
      return {
        id: sessionId(entry.id, `${at}.id`),
        name: string(entry.name, `${at}.name`),
        activity: number(entry.activity, `${at}.activity`),
        windows: entry.windows === undefined ? null : array(entry.windows, `${at}.windows`).map((value, i) => {
          const where = `${at}.windows[${i}]`;
          const window = object(value, where);
          if (typeof window.active !== 'boolean') throw new Error(`${where}.active: expected a boolean`);
          return { id: string(window.id, `${where}.id`), index: number(window.index, `${where}.index`),
            name: string(window.name, `${where}.name`), active: window.active, mark: parseMark(window.mark),
            browserTabs: parsePushedTabs(window.browser_tabs, `${where}.browser_tabs`),
            agents: window.agents === undefined ? null : parseAgents(window.agents, `${where}.agents`) };
        }),
        mark: parseMark(entry.mark),
        topic: entry.topic === null ? null : topicId(entry.topic, `${at}.topic`),
      };
    }),
    pinned: cards(root.pinned, 'pinned'),
    unpinned: parseUnpinned(unpinned),
    no_topic: array(root.no_topic, 'no_topic').map((id, index) =>
      sessionId(id, `no_topic[${index}]`),
    ),
  };
}

/**
 * The snapshot in the layout of the Host's JSON, so that `parseEnvironment`
 * reads it back to an equal snapshot. What the phone saves for the next cold
 * start is this form: the parsed snapshot itself is not a layout the parser reads.
 */
export function encodeEnvironment(snapshot: EnvironmentSnapshot): unknown {
  const card = (each: Card): unknown => {
    const key = each.sortKey === undefined ? {} : { sort_key: each.sortKey };
    switch (each.kind) {
      case 'topic':
        return { kind: 'topic', mark: each.mark, sessions: each.sessions, topic: each.topic, ...key };
      case 'session':
        return { kind: 'session', mark: each.mark, sessions: each.sessions, ...key };
      case 'dormant_session':
        return { kind: 'dormant_session', id: each.id, name: each.name, ...key };
      case 'unknown':
        return { kind: each.sourceKind, mark: each.mark, sessions: each.sessions, ...key };
    }
  };
  return {
    ...(snapshot.sidebar === null ? {} : { sidebar: snapshot.sidebar }),
    sessions: snapshot.sessions.map((session) => ({
      id: session.id,
      name: session.name,
      activity: session.activity,
      mark: session.mark,
      topic: session.topic,
      ...(session.windows === null ? {} : {
        windows: session.windows.map((window) => ({
          id: window.id,
          index: window.index,
          name: window.name,
          active: window.active,
          mark: window.mark,
          ...(window.browserTabs.kind === 'pushed' ? { browser_tabs: window.browserTabs.tabs } : {}),
          ...(window.agents === null ? {} : { agents: window.agents }),
        })),
      }),
    })),
    pinned: snapshot.pinned.map(card),
    unpinned: {
      kind: 'bench_line',
      above: snapshot.unpinned.above.map(card),
      below: snapshot.unpinned.below.map(card),
      ...(snapshot.unpinned.lineKey === undefined ? {} : { sort_key: snapshot.unpinned.lineKey }),
    },
    no_topic: snapshot.no_topic,
  };
}

const AGENT_PHASES: readonly AgentPhase[] = ['starting', 'running'];

function parseAgents(value: unknown, at: string): PaneAgent[] {
  return array(value, at).flatMap((item, index) => {
    const where = `${at}[${index}]`;
    const agent = object(item, where);
    const phase = AGENT_PHASES.find((each) => each === string(agent.phase, `${where}.phase`));
    // A newer Host can name a phase that this phone does not know. Its Pane then keeps the Terminal View, and the rest of
    // the snapshot still applies.
    if (phase === undefined) return [];
    return [{
      pane: string(agent.pane, `${where}.pane`),
      kind: string(agent.kind, `${where}.kind`),
      phase,
      conversation: agent.conversation === null ? null : string(agent.conversation, `${where}.conversation`),
      since: agent.since === null ? null : number(agent.since, `${where}.since`),
    }];
  });
}

/** What the snapshot says of one Pane's Agent. `unsaid`: the Host is older than the `agents` key. */
export type PaneAgentAnswer = { kind: 'unsaid' } | { kind: 'none' } | { kind: 'agent'; agent: PaneAgent };

/**
 * The snapshot's answer for a Pane. A Host that sends `agents` sends it on
 * every Window, so a Pane in no list has no Agent. Without the key on any
 * Window, or without a snapshot, the snapshot says nothing.
 */
export function paneAgentIn(snapshot: EnvironmentSnapshot | null, pane: string): PaneAgentAnswer {
  let said = false;
  for (const session of snapshot?.sessions ?? []) {
    for (const window of session.windows ?? []) {
      if (window.agents === null) continue;
      said = true;
      const agent = window.agents.find((each) => each.pane === pane);
      if (agent !== undefined) return { kind: 'agent', agent };
    }
  }
  return said ? { kind: 'none' } : { kind: 'unsaid' };
}

function parseSidebar(value: unknown): Sidebar | null {
  if (value === undefined) return null;
  const sidebar = object(value, 'sidebar');
  if (typeof sidebar.topics !== 'boolean') throw new Error('sidebar.topics: expected a boolean');
  if (typeof sidebar.sessions !== 'boolean') throw new Error('sidebar.sessions: expected a boolean');
  return { topics: sidebar.topics, sessions: sidebar.sessions };
}

function parseUnpinned(unpinned: Record<string, unknown>): Unpinned {
  switch (unpinned.kind) {
    case 'bench_line': {
      const lineKey = parseSortKey(unpinned.sort_key);
      return {
        above: cards(unpinned.above, 'unpinned.above'),
        below: cards(unpinned.below, 'unpinned.below'),
        ...(lineKey === null ? {} : { lineKey }),
      };
    }
    case 'in_play':
    case 'list':
      throw new HostCliTooOld();
    default:
      throw new Error(`unpinned.kind: unknown value ${JSON.stringify(unpinned.kind)}`);
  }
}

function cards(value: unknown, at: string): Card[] {
  return array(value, at).map((card, index) => parseCard(card, `${at}[${index}]`));
}

/** A key that is not one is no key: the Host is then drawn as a block (`sortKeyed`). */
function parseCard(value: unknown, at: string): Card {
  const card = object(value, at);
  const sortKey = parseSortKey(card.sort_key);
  return { ...parseCardKind(card, at), ...(sortKey === null ? {} : { sortKey }) };
}

function parseCardKind(card: Record<string, unknown>, at: string): Card {
  switch (card.kind) {
    case 'topic': {
      const topic = object(card.topic, `${at}.topic`);
      return {
        kind: 'topic',
        mark: parseMark(card.mark),
        sessions: array(card.sessions, `${at}.sessions`).map((id, i) =>
          sessionId(id, `${at}.sessions[${i}]`),
        ),
        topic: {
          id: topicId(topic.id, `${at}.topic.id`),
          label: string(topic.label, `${at}.topic.label`),
          note: topic.note === null ? null : string(topic.note, `${at}.topic.note`),
          state: parseTopicState(topic.state),
        },
      };
    }
    case 'session': {
      const sessions = array(card.sessions, `${at}.sessions`);
      if (sessions.length !== 1) throw new Error(`${at}.sessions: a live Board Session has one Session`);
      return {
        kind: 'session',
        mark: parseMark(card.mark),
        sessions: [sessionId(sessions[0], `${at}.sessions[0]`)],
      };
    }
    case 'dormant_session':
      return {
        kind: 'dormant_session',
        id: string(card.id, `${at}.id`) as BoardSessionId,
        name: string(card.name, `${at}.name`),
      };
    default:
      return {
        kind: 'unknown',
        sourceKind: typeof card.kind === 'string' ? card.kind : 'unknown',
        mark: parseMark(card.mark),
        sessions: Array.isArray(card.sessions)
          ? card.sessions.filter((id): id is SessionId => typeof id === 'string')
          : [],
      };
  }
}

const MARKS: readonly string[] = ['blocked', 'failed', 'unread', 'done', 'working'];

export function parseMark(value: unknown): Mark | null {
  return typeof value === 'string' && MARKS.includes(value) ? (value as Mark) : null;
}

export function parseTopicState(value: unknown): TopicState {
  return value === 'dormant' || value === 'empty' ? value : 'live';
}

export const sessionId = (value: unknown, at: string) => string(value, at) as SessionId;
export const topicId = (value: unknown, at: string) => string(value, at) as TopicId;
