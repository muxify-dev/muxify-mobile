import type { AgentStatus, Approval, ConversationItem, Entry, Marker } from './conversation';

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
}

export const emptyConversation: ConversationState = {
  id: null, agent: null, status: null, count: 0, entries: [], markers: [], approvals: [],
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
    case 'approval':
      return {
        ...state,
        approvals: [...state.approvals.filter((held) => held.id !== item.approval.id), item.approval],
      };
    case 'approval_closed':
      return { ...state, approvals: state.approvals.filter((held) => held.id !== item.id) };
  }
}

/** The `after` of the next subscription: the highest index held, or null for none. */
export function conversationCursor(state: ConversationState): number | null {
  return state.entries.length === 0 ? null : state.entries[state.entries.length - 1]!.index;
}
