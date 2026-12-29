import { READING, type HostHeaderState } from '@/domain/host-header';
import { outageNotice, touches, type Outage } from '@/domain/outage';
import type { HostTopics } from '@/topics/host-topics';

/** The line below Hosts and the state of the rows it names (ADR 0087). */
export type HostStatusKind = 'problem' | 'not-updated' | 'working';

export interface HostStatus {
  hostId: string;
  name: string;
  kind: HostStatusKind;
  outage?: Outage;
  trying?: boolean;
  text: string;
  /** Whether the Host can be tried again. */
  tryAgain: boolean;
}

export interface HostStatusInput {
  hostId: string;
  name: string;
  state: HostHeaderState;
  outage?: Outage | null;
  trying?: string | null;
  /** Whether the Host has a Host Problem. */
  problem: boolean;
  topics: HostTopics;
}

export function hostStatus({ hostId, name, state, problem, topics, outage, trying }: HostStatusInput): HostStatus | null {
  if (trying) return { hostId, name, kind: 'working', text: trying, tryAgain: false, trying: true, outage: outage ?? undefined };
  if (outage) {
    const { text } = outageNotice(outage, name);
    const edit = outage.cause.kind === 'sign-in' || outage.cause.kind === 'tmux';
    return { hostId, name, kind: 'problem', text, tryAgain: !edit && outage.stage === 'needs-you', outage };
  }
  if (state.text === READING) return null;
  const kind = statusKind(state, problem, topics);
  return kind === null ? null : { hostId, name, kind, text: state.text, tryAgain: state.tryAgain };
}

function statusKind(state: HostHeaderState, problem: boolean, topics: HostTopics): HostStatusKind | null {
  if (state.busy === true) return 'working';
  if (!state.tryAgain) return null;
  return problem || (topics.kind === 'failed' && topics.last === null) ? 'problem' : 'not-updated';
}

/** A Host's state with its name: the state line says the name itself for some states ("Could not reach Dev Host"), and the name leads the others. */
export function statusWords(status: HostStatus): string {
  return status.text.includes(status.name) ? status.text : `${status.name} · ${status.text}`;
}

export function statusItemText(status: HostStatus): string {
  if (status.outage || status.trying) return status.text;
  const words = statusWords(status);
  return status.tryAgain ? `${words} · Try again` : words;
}

export function statusSpoken(status: HostStatus): string {
  return statusWords(status).replaceAll(' · ', ', ');
}

function priority(status: HostStatus): number {
  if (status.trying) return 5;
  switch (status.outage?.stage) {
    case 'needs-you': return 4;
    case 'not-answering': return 3;
    case 'slow': return 2;
    default: return status.tryAgain ? 4 : 1;
  }
}

/** A tap tries every Host that shares the same action, even one without a card. */
export function homeLine(statuses: readonly HostStatus[]) {
  const first = statuses.reduce<HostStatus | null>((best, next) => !best || priority(next) > priority(best) ? next : best, null);
  if (!first) return null;
  const text = statusItemText(first);
  const retry = statuses.filter((it) => it.tryAgain && statusItemText(it) === text).map((it) => it.hostId);
  const cause = first.outage?.cause.kind;
  const edit = first.outage?.stage === 'needs-you' && (cause === 'sign-in' || cause === 'tmux');
  return { text, failed: priority(first) === 4, retry, ...(edit ? { edit: first.hostId } : {}) };
}

export function onCards(status: HostStatus | null, kind?: 'topic' | 'session'): HostStatus | undefined {
  if (!status) return undefined;
  if (status.outage) {
    return !kind || touches(status.outage, { kind, hostId: status.hostId, id: '' }) ? status : undefined;
  }
  return status.kind === 'working' ? undefined : status;
}
