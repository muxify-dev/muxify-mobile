/**
 * What the Host says about one Topic, in a Host Server's `topic` push, as the
 * Attach holds it. Sessions and Windows keep the order they came in,
 * which is the Mac's order.
 */

import {
  parseTopicState,
  parseMark,
  type SnapshotSession,
  sessionId,
  topicId,
  type Card,
  type Mark,
  type SessionId,
  type TopicId,
  type TopicState,
} from './environment';
import { parsePushedTabs, UNKNOWN_TABS, type BrowserTabs } from '@/browser/tabs';

import { array, number, object, string } from './json-shape';

/** The marks one Agent can give. Weakest first, as desktop Muxify's `AgentMark` orders them. */
export type AgentMark = Extract<Mark, 'working' | 'done' | 'failed' | 'blocked'>;

const AGENT_MARKS: readonly AgentMark[] = ['working', 'done', 'failed', 'blocked'];

export interface TopicWindow {
  id: string;
  index: number;
  name: string;
  /** The strongest Agent mark of the Window's Panes. */
  mark: Mark | null;
  /** The Window's Browser Tabs as the Host Server pushed them. */
  browserTabs: BrowserTabs;
}

export interface TopicSession {
  id: SessionId;
  name: string;
  /** The Topic push names the folder. A Listing can omit it. */
  directory?: string;
  /** Desktop gives a Worktree a base commit only when the Topic made it. */
  newWorktreeBaseName?: string;
  /** Null when an old CLI did not include Windows in its Listing. */
  windows: TopicWindow[] | null;
}

export interface TopicDetail {
  id: TopicId;
  label: string;
  note: string | null;
  state: TopicState;
  /** The live Sessions. A Dormant or Empty Topic has none. */
  sessions: TopicSession[];
  /** The Panes where an Agent runs, by Pane id, as the Host said when it sent the Topic. */
  agentPanes: readonly string[];
}

function newWorktreeBaseName(session: Record<string, unknown>): string | undefined {
  const tree = session.worktree;
  if (!tree || typeof tree !== 'object' || !('base' in tree) || !('path' in tree)) return undefined;
  if (typeof tree.base !== 'string' || !tree.base || typeof tree.path !== 'string' || tree.path !== session.directory) return undefined;
  return typeof session.base_name === 'string' ? session.base_name : undefined;
}

/**
 * Parses the answer once, at the boundary. Throws with the path of the first
 * thing that is wrong. An Agent field that is missing or unknown gives no
 * mark and never throws, because a newer desktop Muxify may send a status
 * this phone does not know.
 */
export function parseTopicDetail(json: unknown): TopicDetail {
  const topic = object(object(json, 'answer').topic, 'topic');
  const agentPanes: string[] = [];
  return {
    id: topicId(topic.id, 'topic.id'),
    label: string(topic.label, 'topic.label'),
    note: topic.note === null ? null : string(topic.note, 'topic.note'),
    state: parseTopicState(topic.state),
    sessions: array(topic.sessions, 'topic.sessions').map((value, i) => {
      const at = `topic.sessions[${i}]`;
      const session = object(value, at);
      return {
        id: sessionId(session.id, `${at}.id`),
        name: string(session.name, `${at}.name`),
        directory: typeof session.directory === 'string' ? session.directory : undefined,
        newWorktreeBaseName: newWorktreeBaseName(session),
        windows: array(session.windows, `${at}.windows`).map((window, w) =>
          parseWindow(window, `${at}.windows[${w}]`, agentPanes),
        ),
      };
    }),
    agentPanes,
  };
}

/** Parses one Window, and adds the ids of its Panes where an Agent runs to `agentPanes`. */
function parseWindow(value: unknown, at: string, agentPanes: string[]): TopicWindow {
  const window = object(value, at);
  const panes = Array.isArray(window.panes) ? window.panes : [];
  for (const [p, pane] of panes.entries()) {
    const { agent, id } = object(pane, `${at}.panes[${p}]`);
    if (typeof agent === 'object' && agent !== null) agentPanes.push(string(id, `${at}.panes[${p}].id`));
  }
  return {
    id: string(window.id, `${at}.id`),
    index: number(window.index, `${at}.index`),
    name: string(window.name, `${at}.name`),
    mark: 'mark' in window ? parseMark(window.mark) : strongest(
      array(window.panes, `${at}.panes`).map((pane, p) =>
        agentMark(object(pane, `${at}.panes[${p}]`).agent),
      ),
    ),
    browserTabs: parsePushedTabs(window.browser_tabs, `${at}.browser_tabs`, window.tabs_revision),
  };
}

/**
 * The mark of one Pane's Agent, by desktop Muxify's rule: working shows while
 * it works, blocked while it stays blocked, and done and failed only while
 * Unread. The phone cannot read the Mac's `notifications.*_enabled`, so it
 * shows every kind.
 */
function agentMark(agent: unknown): AgentMark | null {
  if (typeof agent !== 'object' || agent === null) return null;
  const { status, unread } = agent as { status?: unknown; unread?: unknown };
  switch (status) {
    case 'working':
    case 'blocked':
      return status;
    case 'done':
    case 'failed':
      return unread === true ? status : null;
    default:
      return null;
  }
}

function strongest(marks: (AgentMark | null)[]): AgentMark | null {
  return marks.reduce<AgentMark | null>(
    (best, mark) =>
      mark !== null && (best === null || AGENT_MARKS.indexOf(mark) > AGENT_MARKS.indexOf(best))
        ? mark
        : best,
    null,
  );
}

/** What one read of a Topic came to. */
export type TopicRead = { kind: 'shown'; topic: TopicDetail } | { kind: 'failed'; error: string };

/** What a screen says when the Host Server pushes that its Topic is gone. */
export const TOPIC_GONE = 'This Topic no longer exists on the Host.';

/**
 * The Topic read held by the Attach. A read in flight and a failed read both keep
 * the last answer, so a return to the screen does not blank it and a Host
 * that drops the Connection still shows what it last said.
 */
export type TopicView =
  | { kind: 'loading'; last: TopicDetail | null }
  | { kind: 'failed'; error: string; last: TopicDetail | null }
  | { kind: 'shown'; topic: TopicDetail };

export const TOPIC_UNASKED: TopicView = { kind: 'loading', last: null };

/** Where the screen starts: on the seed, when there is one, while it reads. */
export function topicStartingFrom(seed: TopicDetail | null): TopicView {
  return seed ? { kind: 'loading', last: seed } : TOPIC_UNASKED;
}

/**
 * A Topic as the Host Screen's pushed snapshot already knows it: its card,
 * with its live Sessions and Windows in card order. A Session id the snapshot
 * does not contain is left out.
 */
export function seededTopic(
  card: Extract<Card, { kind: 'topic' }>,
  sessions: ReadonlyMap<SessionId, Pick<SnapshotSession, 'name' | 'windows'>>,
): TopicDetail {
  return {
    ...card.topic,
    sessions: card.sessions.flatMap((id) => {
      const session = sessions.get(id);
      return session === undefined ? [] : [{ id, name: session.name, windows: session.windows }];
    }),
    // The snapshot names no Panes.
    agentPanes: [],
  };
}

/** The seed passed to Add a Session. */
export function topicSeedParam(seed: TopicDetail): string {
  return JSON.stringify(seed);
}

/** A route param is open to any deep link, so a bad one gives no seed and the screen reads as before. */
export function topicSeedFromParam(param: string | undefined): TopicDetail | null {
  if (param === undefined) return null;
  try {
    const topic = object(JSON.parse(param), 'seed');
    return {
      id: topicId(topic.id, 'seed.id'),
      label: string(topic.label, 'seed.label'),
      note: topic.note === null ? null : string(topic.note, 'seed.note'),
      state: parseTopicState(topic.state),
      sessions: array(topic.sessions, 'seed.sessions').map((value, i) => {
        const session = object(value, `seed.sessions[${i}]`);
        return {
          id: sessionId(session.id, `seed.sessions[${i}].id`),
          name: string(session.name, `seed.sessions[${i}].name`),
          directory: typeof session.directory === 'string' ? session.directory : undefined,
          newWorktreeBaseName: typeof session.newWorktreeBaseName === 'string' ? session.newWorktreeBaseName : undefined,
          windows: session.windows == null ? null : array(session.windows, `seed.sessions[${i}].windows`).map((value, w) => {
            const at = `seed.sessions[${i}].windows[${w}]`;
            const window = object(value, at);
            return { id: string(window.id, `${at}.id`), index: number(window.index, `${at}.index`),
              name: string(window.name, `${at}.name`), mark: parseMark(window.mark), browserTabs: UNKNOWN_TABS };
          }),
        };
      }),
      agentPanes: Array.isArray(topic.agentPanes) ? topic.agentPanes.filter((id): id is string => typeof id === 'string') : [],
    };
  } catch {
    return null;
  }
}

export function loadingTopic(previous: TopicView): TopicView {
  return { kind: 'loading', last: lastTopic(previous) };
}

export function settledTopic(previous: TopicView, read: TopicRead): TopicView {
  return read.kind === 'failed' ? { ...read, last: lastTopic(previous) } : read;
}

export function lastTopic(view: TopicView): TopicDetail | null {
  return view.kind === 'shown' ? view.topic : view.last;
}
