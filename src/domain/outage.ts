import type { InlineNotice } from './inline-notice';
import type { NoticeAction } from './screen-notice';

export type Cause = { kind: 'host' | 'sign-in' | 'tmux' | 'host-server' } | { kind: 'page'; tabId: string };
export type Stage = 'slow' | 'not-answering' | 'needs-you';

export interface OutageWait {
  hostId: string;
  cause: Cause;
  since: number;
  refused: boolean;
}

export interface Outage {
  hostId: string;
  cause: Cause;
  since: number;
  stage: Stage;
}

// ADR 0110. The first two times follow the Link Watch's probe and the end of its quick tries.
const STAGES = [
  { at: 8_000, stage: 'slow' },
  { at: 18_000, stage: 'not-answering' },
  { at: 60_000, stage: 'needs-you' },
] as const;

export function nextStageAt(elapsed: number): number | null {
  return STAGES.find(({ at }) => at > elapsed)?.at ?? null;
}

function stageAt(elapsed: number): Stage | null {
  return STAGES.findLast(({ at }) => elapsed >= at)?.stage ?? null;
}

/** Count from the first loss, even when a new try is in progress. */
export function outageOf(wait: OutageWait, now: number): Outage | null {
  const { hostId, cause, since, refused } = wait;
  const stage = refused ? 'needs-you' : stageAt(now - since);
  return stage && { hostId, cause, since, stage };
}

export function touches(outage: Outage, record: {
  kind: 'host' | 'session' | 'window' | 'topic' | 'tab';
  hostId: string;
  id: string;
}): boolean {
  if (outage.hostId !== record.hostId) return false;
  switch (outage.cause.kind) {
    case 'host':
    case 'sign-in':
      return true;
    case 'tmux':
      return record.kind === 'session' || record.kind === 'window';
    case 'host-server':
      return record.kind === 'topic' || record.kind === 'tab';
    case 'page':
      return record.kind === 'tab' && record.id === outage.cause.tabId;
  }
}

export function signInRefused(hostName: string): string {
  return `${hostName} did not accept the sign-in.`;
}

/** The line below the M. A link that has no Host name yet uses the same stages. */
export function loadingWords(stage: Stage, hostName?: string): string {
  switch (stage) {
    case 'slow': return 'This is taking longer than usual.';
    case 'not-answering': return `${hostName ?? 'The Host'} does not answer. Trying again.`;
    case 'needs-you': return `Still no answer. Check that ${hostName ?? 'the Host'} is on and that this phone is online.`;
  }
}

/** A Wait without a known cause can be a write. Do not promise another try. */
export function waitNote(elapsed: number, hostName?: string): string | null {
  const stage = stageAt(elapsed);
  if (!stage) return null;
  if (!hostName && stage === 'not-answering') return 'This is taking too long. Something may be wrong.';
  return loadingWords(stage, hostName);
}

/** A list names its Host. An open Session already tells the user where they are. */
export function outageNotice(
  outage: Outage,
  hostName: string,
  actions: readonly NoticeAction[] = [],
  place: 'list' | 'session' = 'list',
): InlineNotice {
  const { cause, stage, hostId, since } = outage;
  const key = JSON.stringify([hostId, cause.kind, cause.kind === 'page' ? cause.tabId : null]);
  const subject = {
    host: place === 'session' ? 'Host' : hostName,
    'sign-in': hostName,
    tmux: 'tmux',
    'host-server': 'Host Server',
    page: 'Page',
  }[cause.kind];
  if (stage === 'needs-you') {
    const [text, title] = {
      host: ['No answer · Try now', loadingWords(stage, hostName)],
      'sign-in': ['Sign-in refused · Edit Host', signInRefused(hostName)],
      tmux: ['tmux unavailable · Edit Host', `tmux is not on ${hostName}.`],
      'host-server': ['Host Server unavailable · Try now', `The Host Server on ${hostName} is unavailable.`],
      page: ['Not opened · Try again', 'The page did not load.'],
    }[cause.kind];
    return { kind: 'problem', key, text, at: since, more: { title, actions } };
  }
  const text = stage === 'not-answering' ? `${subject} not answering`
    : cause.kind === 'host' && place === 'session' ? 'Reconnecting' : `${subject} is slow`;
  return { kind: 'busy', key, text, since };
}
