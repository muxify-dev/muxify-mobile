import type { AdapterFailure, AgentStatus, Approval, ConversationItem, Entry, Head, HeadVerb, Marker, ThreadActivity } from './conversation';

/**
 * What the phone holds of one Agent conversation: the Entries in index order,
 * each index once, and the Markers and open Approvals the Host sent.
 * `count` is the Entries the Transcript has, which the Host's `head` says and
 * a later Entry can raise.
 */
export interface ConversationState {
  id: string | null;
  agent: string | null;
  status: AgentStatus | null;
  count: number;
  entries: readonly Entry[];
  markers: readonly Marker[];
  approvals: readonly Approval[];
  /** The latest `thread_activity` of each sub-agent, by thread id. */
  activity: Readonly<Record<string, ThreadActivity>>;
  /** What the last `head` said the Agent's Chat Adapter takes. */
  verbs: readonly HeadVerb[];
  /** What the last `head` said: the Agent's Chat Adapter cannot run. */
  adapterFailure: AdapterFailure | null;
}

export const emptyConversation: ConversationState = {
  id: null, agent: null, status: null, count: 0, entries: [], markers: [], approvals: [], activity: {}, verbs: [], adapterFailure: null,
};

/**
 * The state after one item. Items push state, so a second copy of an Entry or
 * a Marker replaces the first. A `head` with a new `id` drops everything held;
 * with the same `id` it drops the Entries at its `count` and above (the
 * Transcript got shorter) and the Approvals that it does not list.
 */
export function reduceConversation(state: ConversationState, item: ConversationItem): ConversationState {
  switch (item.kind) {
    case 'head': {
      const { head } = item;
      const held = head.id === state.id ? state : emptyConversation;
      return {
        id: head.id,
        agent: head.agent,
        status: head.status,
        count: head.count,
        entries: held.entries.filter((entry) => entry.index < head.count),
        markers: held.markers.filter((marker) => marker.before <= head.count),
        approvals: held.approvals.filter((approval) => head.approvals.includes(approval.id)),
        activity: held.activity,
        verbs: head.verbs,
        adapterFailure: head.adapterFailure,
      };
    }
    case 'entry': {
      const { entry } = item;
      const last = state.entries[state.entries.length - 1];
      const entries =
        last === undefined || entry.index > last.index
          ? [...state.entries, entry]
          : [...state.entries.filter((held) => held.index !== entry.index), entry].sort((a, b) => a.index - b.index);
      return { ...state, count: Math.max(state.count, entry.index + 1), entries };
    }
    case 'marker': {
      const { marker } = item;
      const same = (held: Marker) => held.before === marker.before && held.kind === marker.kind;
      return state.markers.some(same) ? state : { ...state, markers: [...state.markers, marker] };
    }
    case 'thread_activity':
      return { ...state, activity: { ...state.activity, [item.activity.thread]: item.activity } };
    case 'approval':
      return {
        ...state,
        approvals: [...state.approvals.filter((held) => held.id !== item.approval.id), item.approval],
      };
    case 'approval_closed':
      return { ...state, approvals: state.approvals.filter((held) => held.id !== item.id) };
  }
}

/**
 * The state with `older`, an answer to `conversation_entries`, in front of
 * the Entries held. Only the Entries before the first one held count, each
 * index once, so a late or repeated page adds no copy. A page for another
 * conversation (a `head` reset came first) changes nothing.
 */
export function withOlderEntries(state: ConversationState, conversation: string, older: readonly Entry[]): ConversationState {
  const first = state.entries[0];
  if (conversation !== state.id || first === undefined) return state;
  const seen = new Set<number>();
  const front = older
    .filter((entry) => entry.index < first.index && !seen.has(entry.index) && seen.add(entry.index))
    .sort((a, b) => a.index - b.index);
  return front.length === 0 ? state : { ...state, entries: [...front, ...state.entries] };
}

/** The most Entries the Host sends when a subscription opens, or when its `after` is further behind. */
export const OPEN_COUNT = 200;

/**
 * The state when a subscription that asked `after` hears its first `head`.
 * When the Transcript grew more than `OPEN_COUNT` past `after`, the Host
 * sends only its last Entries, so the held ones would sit above a gap. They
 * go: the rows stay one run of Entries, and scrolling up reads them again.
 */
export function resumedAt(state: ConversationState, after: number | null, head: Head): ConversationState {
  if (after === null || head.id !== state.id || head.count - (after + 1) <= OPEN_COUNT) return state;
  return { ...state, entries: [] };
}

/** The `after` of the next subscription: the highest index held, or null for none. */
export function conversationCursor(state: ConversationState): number | null {
  return state.entries.length === 0 ? null : state.entries[state.entries.length - 1]!.index;
}
