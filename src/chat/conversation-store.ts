import type { AdapterFailure, AgentStatus, Approval, BackgroundTask, ConversationEntries, ConversationItem, Entry, Head, HeadVerb, Marker, Subagent, TurnSpan } from './conversation';

/**
 * What the phone holds of one Agent conversation: the Entries in index order,
 * each index once, and the Markers and open Approvals the Host sent.
 * `count` is the Entries the Transcript has, which the Host's `head` says and
 * a later Entry can raise.
 */
export interface ConversationState {
  id: string | null;
  agent: string | null;
  /** What the last `head` said: the Agent has not reported yet. */
  starting: boolean;
  status: AgentStatus | null;
  count: number;
  entries: readonly Entry[];
  markers: readonly Marker[];
  turns: Readonly<Partial<Record<number, TurnSpan>>>;
  /** Add this to the phone's clock to compare it with Transcript times. */
  clockOffset: number;
  approvals: readonly Approval[];
  /**
   * The Host's last list of the conversation's sub-agents at every depth. Null while the Host sent none: an older Host,
   * which the phone shows with no sub-agent running.
   */
  subagents: readonly Subagent[] | null;
  /** The Host's list of the shells and Monitors that run: null while the Host sent none. */
  tasks: readonly BackgroundTask[] | null;
  /** What the last `head` said the Agent's Chat Adapter takes. */
  verbs: readonly HeadVerb[];
  /** What the last `head` said: the Agent's Chat Adapter cannot run. */
  adapterFailure: AdapterFailure | null;
  /** What the last `head` said: why the Pane takes no input for this conversation. */
  sendOff: string | null;
  /** What the last `head` said: the Agent's own reviewer decides on a request now. */
  autoReview: boolean;
}

export const emptyConversation: ConversationState = {
  id: null, agent: null, starting: false, status: null, count: 0, entries: [], markers: [], turns: {}, clockOffset: 0,
  approvals: [], subagents: null, tasks: null, verbs: [], adapterFailure: null, sendOff: null, autoReview: false,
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
        starting: head.starting,
        status: head.status,
        count: head.count,
        entries: held.entries.filter((entry) => entry.index < head.count),
        markers: held.markers.filter((marker) => marker.before <= head.count),
        turns: head.count < held.count ? turnsBefore(held, head.count) : held.turns,
        clockOffset: held.clockOffset,
        approvals: held.approvals.filter((approval) => head.approvals.includes(approval.id)),
        subagents: held.subagents,
        tasks: held.tasks,
        verbs: head.verbs,
        adapterFailure: head.adapterFailure,
        sendOff: head.sendOff,
        autoReview: head.autoReview,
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
      const held = state.markers.find(same);
      if (held === undefined) return { ...state, markers: [...state.markers, marker] };
      if (marker.at === null || marker.at === held.at) return state;
      return { ...state, markers: state.markers.map((each) => each === held ? marker : each) };
    }
    case 'turn':
      return { ...state, turns: { ...state.turns, [item.turn.turn]: item.turn } };
    case 'subagents':
      return { ...state, subagents: item.list };
    case 'tasks':
      return { ...state, tasks: item.list };
    case 'approval':
      return {
        ...state,
        approvals: [...state.approvals.filter((held) => held.id !== item.approval.id), item.approval],
      };
    case 'approval_closed':
      return { ...state, approvals: state.approvals.filter((held) => held.id !== item.id) };
  }
}

function turnsBefore(state: ConversationState, count: number): ConversationState['turns'] {
  const firstRemoved = state.entries.find((entry) => entry.index >= count);
  if (firstRemoved === undefined) return state.turns;
  // The cut can fall inside a turn. Its old end no longer describes the Transcript.
  return Object.fromEntries(Object.entries(state.turns).filter(([turn]) => Number(turn) < firstRemoved.turn));
}

/**
 * The state with `older`, an answer to `conversation_entries`, in front of
 * the Entries held. Only the Entries before the first one held count, each
 * index once, so a late or repeated page adds no copy. A page for another
 * conversation (a `head` reset came first) changes nothing.
 */
export function withOlderEntries(state: ConversationState, conversation: string, older: ConversationEntries): ConversationState {
  const first = state.entries[0];
  if (conversation !== state.id || first === undefined) return state;
  const seen = new Set<number>();
  const front = older.entries
    .filter((entry) => entry.index < first.index && !seen.has(entry.index) && seen.add(entry.index))
    .sort((a, b) => a.index - b.index);
  if (front.length === 0) return state;
  const turns = { ...state.turns };
  for (const span of older.turns) {
    const held = turns[span.turn];
    // A pending page can arrive after the live feed has already supplied the end.
    if (held === undefined || (held.ended === null && span.ended !== null)) turns[span.turn] = span;
  }
  return { ...state, turns, entries: [...front, ...state.entries] };
}

/**
 * The most UTF-8 bytes of a user or Agent message that the phone reads whole
 * and draws in its row. The Host cuts every Entry it pushes at 4 KiB, which
 * keeps the first 200 Entries small, but a message is what the user reads, so
 * the feed reads each cut one whole. A longer message is a paste, not a reply:
 * one text view of it would stall the Chat View, so it keeps "Show all".
 */
export const WHOLE_MESSAGE_BYTES = 256 * 1024;

/** A user or Agent message that the Host cut, which the feed reads whole. A `meta` Entry is part of a Marker line, with no text drawn. */
export function isCutMessage(entry: Entry): boolean {
  return (entry.role === 'user' || entry.role === 'assistant') && entry.meta === null
    && entry.clipped !== null && entry.clipped <= WHOLE_MESSAGE_BYTES;
}

/**
 * The state with `whole`, the Host's whole read of the cut Entry `cut`, in
 * its place. Only the same Entry object counts: a `head` reset, a shorter
 * Transcript or a new copy of the Entry since the read changes nothing, and a
 * new copy is read again. An answer that is still cut changes nothing.
 */
export function withWholeEntry(state: ConversationState, conversation: string, cut: Entry, whole: Entry): ConversationState {
  if (conversation !== state.id || whole.index !== cut.index || whole.clipped !== null) return state;
  const at = state.entries.indexOf(cut);
  if (at === -1) return state;
  const entries = state.entries.slice();
  entries[at] = whole;
  return { ...state, entries };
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
  return { ...state, entries: [], turns: {} };
}

/** The `after` of the next subscription: the highest index held, or null for none. */
export function conversationCursor(state: ConversationState): number | null {
  return state.entries.length === 0 ? null : state.entries[state.entries.length - 1]!.index;
}
