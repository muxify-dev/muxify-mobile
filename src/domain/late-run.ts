import type { Typing } from './typing';

export type Act = 'pick' | 'split' | 'new-window' | 'stop' | 'answer-approval' | 'scroll-program';
export type LateRun = { waits: 'until-linked' } | { waits: 'for'; ms: number } | { waits: 'never' };

export const LATE_RUN = {
  pick: { waits: 'until-linked' },
  split: { waits: 'for', ms: 30_000 },
  'new-window': { waits: 'for', ms: 30_000 },
  stop: { waits: 'never' },
  'answer-approval': { waits: 'never' },
  'scroll-program': { waits: 'never' },
} as const satisfies Record<Act, LateRun>;

export type ActAnswer = 'now' | 'waits' | 'needs-link' | 'switching' | 'host-key' | 'stopped';

export function answerAct(act: Act, typing: Typing): ActAnswer {
  switch (typing.kind) {
    case 'open': return 'now';
    case 'stopped': return 'stopped';
    case 'waiting':
      if (typing.for === 'host-key' || typing.for === 'switching') return typing.for;
      return LATE_RUN[act].waits === 'never' ? 'needs-link' : 'waits';
  }
}
