import type { ConversationState } from './conversation-store';

/**
 * A message that the docked Composer sent to the Pane's Agent, which the
 * Agent's Transcript does not have yet. The Chat View draws it as a dimmed
 * user bubble after the Entries, until a user Entry takes its place.
 */
export interface PendingMessage {
  readonly id: string;
  /** The bubble's text: the Draft's text, and the names of its Attachments. */
  readonly text: string;
  /**
   * The conversation it went to. Null when the Agent had no conversation yet:
   * the first conversation that comes is its own.
   */
  readonly conversation: string | null;
  /** The Transcript's Entry count when the send began: the user Entry it waits for has this index or a higher one. */
  readonly from: number;
  /** The Lane delivered it, or the Host took its Say. Until then it is "Sending…". */
  readonly sent: boolean;
  /**
   * The index of the user Entry that a Say made of it, when the Host's answer
   * gave one: the Entry with this index takes its place, whatever its turn.
   * Null for a paste, and for a Say that the Agent could not index yet.
   */
  readonly index: number | null;
}

const NONE: readonly PendingMessage[] = [];

/**
 * The Pending Messages that still wait after the Pane's conversation became
 * `conversation`, oldest first. A message with an `index` waits for the Entry
 * with that index. Each other message waits for a user Entry that opens a
 * turn at or after its `from`: such Entries take the place of the messages
 * one for each, first in, first out. The text is not compared: the Agent can
 * change it. A message of another conversation goes, and all of them go when
 * no Agent runs in the Pane. Returns `pending` itself when nothing changed.
 */
export function stillPending(
  pending: readonly PendingMessage[],
  conversation: Pick<ConversationState, 'id' | 'agent' | 'entries'>,
): readonly PendingMessage[] {
  if (pending.length === 0) return pending;
  if (conversation.agent === null) return NONE;
  const { id } = conversation;
  const mine = pending.flatMap((message) => {
    if (message.conversation === id) return [message];
    return message.conversation === null && id !== null ? [{ ...message, conversation: id }] : [];
  });
  const held = new Set(conversation.entries.map((entry) => entry.index));
  // An Entry that a Say named is that message's, and opens no turn for another.
  const claimed = new Set(mine.flatMap((message) => (message.index === null ? [] : [message.index])));
  // A user or command Entry opens a turn when its turn is past the one of the Entry before it. Text that no person
  // sent, such as a task notification or a command's output, is an Entry of the turn that runs, and takes no message.
  const openers = conversation.entries.filter((entry, at, all) =>
    (entry.role === 'user' || entry.role === 'command') && entry.meta === null && !claimed.has(entry.index)
    && (at === 0 || entry.turn > all[at - 1].turn));
  let last = -1;
  const rest = mine.filter((message) => {
    if (message.index !== null) return !held.has(message.index);
    const opener = openers.find((entry) => entry.index >= message.from && entry.index > last);
    if (opener === undefined) return true;
    last = opener.index;
    return false;
  });
  const same = rest.length === pending.length && rest.every((message, i) => message === pending[i]);
  return same ? pending : rest.length === 0 ? NONE : rest;
}

/** The names of the built-in Agents. Any other Agent, such as `membr`, goes by the name its Pane gave, as on the Mac. */
const AGENT_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', pi: 'Pi' };

/** The line under a Pending Message's bubble. */
export function pendingLine(message: PendingMessage, agent: string | null): string {
  if (!message.sent) return 'Sending…';
  const name = agent === null ? 'the Agent' : AGENT_NAMES[agent] ?? agent;
  return `Sent · waiting for ${name}`;
}
