import { READING, type HostHeaderState } from '@/domain/host-header';
import type { HostTopics } from '@/topics/host-topics';

/**
 * What a Host that is not live shows on its cards and in Home's status button
 * (ADR 0087): a Host Problem or a failed first read, a Listing that is not
 * updated, or work that runs (a read, an update, an install, a try).
 */
export type HostStatusKind = 'problem' | 'not-updated' | 'working';

export interface HostStatus {
  hostId: string;
  name: string;
  kind: HostStatusKind;
  /** The Host's state line: "Could not reach Hetzner · 2 min", "Not updated · 3 min", "Installing Muxify…". */
  text: string;
  /** Whether the Host can be tried again. */
  tryAgain: boolean;
}

export interface HostStatusInput {
  hostId: string;
  name: string;
  state: HostHeaderState;
  /** Whether the Host has a Host Problem. */
  problem: boolean;
  topics: HostTopics;
}

/** What the Host shows, or null while it is live. A first read ("Reading…") is work; a collapsed or unavailable Host shows nothing. */
export function hostStatus({ hostId, name, state, problem, topics }: HostStatusInput): HostStatus | null {
  const kind = statusKind(state, problem, topics);
  return kind === null ? null : { hostId, name, kind, text: state.text, tryAgain: state.tryAgain };
}

function statusKind(state: HostHeaderState, problem: boolean, topics: HostTopics): HostStatusKind | null {
  if (state.busy === true || state.text === READING) return 'working';
  if (!state.tryAgain) return null;
  return problem || (topics.kind === 'failed' && topics.last === null) ? 'problem' : 'not-updated';
}

/** A Host's state with its name: the state line says the name itself for some states ("Could not reach Dev Host"), and the name leads the others. */
export function statusWords(status: HostStatus): string {
  return status.text.includes(status.name) ? status.text : `${status.name} · ${status.text}`;
}

/** The words of a Host's status in the bar menu: its name with its state, and Try again at the end when it has one. */
export function statusItemText(status: HostStatus): string {
  const words = statusWords(status);
  return status.tryAgain ? `${words} · Try again` : words;
}

/** What VoiceOver reads after the label of a row of this Host, which the glyph in the row's icon slot shows to the eye only: "Could not reach Dev Host, 2 min". The row's label stays the same, so a Host that is lost or comes back changes no name. */
export function statusSpoken(status: HostStatus): string {
  return statusWords(status).replaceAll(' · ', ', ');
}

/** What the status button's accessibility hint says after its label "Host status": the worst state of any Host, and how many order changes wait for Show. */
export function statusButtonHint(statuses: readonly HostStatus[], waiting: number): string {
  const state = statuses.some((status) => status.kind === 'problem') ? 'A Host has a problem'
    : statuses.some((status) => status.kind === 'not-updated') ? 'A Host is not updated'
      : statuses.length > 0 ? 'A Host is working' : null;
  const changes = waiting === 0 ? null : `${waiting} ${waiting === 1 ? 'change waits' : 'changes wait'} for Show`;
  return [state, changes].filter((part) => part !== null).join('. ');
}

/** The SF Symbol of the status button: the worst state of any Host. Order changes that wait have their own symbol, when no Host has a state. */
export function statusButtonSymbol(statuses: readonly HostStatus[]): 'exclamationmark.triangle' | 'clock.badge.exclamationmark' | 'arrow.triangle.2.circlepath' | 'arrow.up.arrow.down' {
  if (statuses.length === 0) return 'arrow.up.arrow.down';
  if (statuses.some((status) => status.kind === 'problem')) return 'exclamationmark.triangle';
  if (statuses.some((status) => status.kind === 'not-updated')) return 'clock.badge.exclamationmark';
  return 'arrow.triangle.2.circlepath';
}

/** What a Host's cards show of its status: work shows only in the bar, as it is short. */
export const onCards = (status: HostStatus | null): HostStatus | undefined => (status === null || status.kind === 'working' ? undefined : status);
