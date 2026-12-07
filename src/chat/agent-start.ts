import { agentName } from './conversation';

/**
 * An Agent whose process runs in a Pane and has not reported yet (the Host's
 * Agent Start). `since` is when the Host first saw it, in seconds since 1970 on
 * the Host's clock, or null when the Host cannot say.
 */
export interface AgentStart {
  agent: string;
  since: number | null;
}

/** How long a start may take before the Chat View says that it is slow. */
export const START_HINT_MS = 15_000;

/** The Chat View's line while the Agent starts. */
export function startingLine(agent: string): string {
  return `Starting ${agentName(agent)}…`;
}

/** The Chat View's line when the start takes long: the Agent may wait for an answer that only its terminal shows. */
export function slowStartLine(agent: string): string {
  return `${agentName(agent)} is taking long to start. It can be waiting for an answer in its terminal.`;
}

/**
 * Milliseconds until the start counts as slow, or 0 when it does. It counts
 * from the Host's `since`, which `clockOffset` (what the feed's head says the
 * Host's clock is ahead of the phone's) turns into the phone's time. With no
 * `since` it counts from `shownAt`, when the phone first showed the start.
 */
export function slowStartIn(start: AgentStart, shownAt: number, now: number, clockOffset: number): number {
  const began = start.since === null ? shownAt : start.since * 1000 - clockOffset;
  return Math.max(0, began + START_HINT_MS - now);
}
