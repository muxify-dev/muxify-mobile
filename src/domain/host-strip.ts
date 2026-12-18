import type { HostHeaderState } from '@/domain/host-header';

/** One Host that is not live, as the strip names it. */
export interface StripHost {
  hostId: string;
  name: string;
  /** What the Host's state line says: a Host Problem, a failed read, "Not updated · 3 min", or the step of a try. */
  state: HostHeaderState;
}

/**
 * The one line above Home's list when a Host is not live (ADR 0082). One Host
 * gets its own words and its own Try again; two or more share one line that
 * names them, and its Details list each with its Try again.
 */
export type HostStrip =
  | { kind: 'one'; host: StripHost; text: string }
  | { kind: 'many'; hosts: StripHost[]; text: string };

/** A Host is not live while it has a Host Problem, a failed read or a Listing that is not updated (Try again), or while a try runs. */
export const isNotLive = (state: HostHeaderState): boolean => state.tryAgain || state.busy === true;

/**
 * The strip for the Hosts of Home, in the order of Settings, or null when
 * every Host is live.
 */
export function hostStrip(hosts: readonly StripHost[]): HostStrip | null {
  const notLive = hosts.filter((host) => isNotLive(host.state));
  if (notLive.length === 0) return null;
  if (notLive.length === 1) {
    const host = notLive[0]!;
    // A Host Problem's words already name the Host: "Could not reach Studio Mac".
    return { kind: 'one', host, text: host.state.text.includes(host.name) ? host.state.text : `${host.name} · ${host.state.text}` };
  }
  return { kind: 'many', hosts: notLive, text: `${notLive.map((host) => host.name).join(', ')} · Not updated` };
}
