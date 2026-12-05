import { seconds } from '@/diagnostics/measure';

/** One part of a connect, in the order it ran: `tailscale`, `ssh`, `host-server start`, `topics`. */
export interface ConnectPart {
  name: string;
  ms: number;
}

/**
 * The one line that says where a connect spent its time, so the slow step
 * is the largest number on it:
 * `connect 4.2 s: tailscale 0.9, ssh 0.3, host-server start 3.1, topics 0.8`.
 * A connect that did not reach its first Listing says how it ended after
 * the parts it did reach: `connect 12.4 s: ssh 0.3; Sessions only: no answer`.
 */
export function connectSummary(totalMs: number, parts: readonly ConnectPart[], end?: string): string {
  const named = parts.map((part) => `${part.name} ${seconds(part.ms)}`).join(', ');
  return `connect ${seconds(totalMs)} s${named ? `: ${named}` : ''}${end ? `; ${end}` : ''}`;
}
