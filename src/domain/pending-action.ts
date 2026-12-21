import type { HostWrite, HostWriteStep, HostWriteWords } from './host-write';

/**
 * A Pending Action: what the screen shows of one ask, from the tap until its
 * end (CONTEXT.md). It is the view of a Host Write's state, as a Host Write
 * is the runner's (`host-write.ts`). Its end is one of three: done, failed or
 * unsure. It stops its Target and nothing else.
 */

/** The one thing a Pending Action acts on, such as a write target or a Session's id. Two Pending Actions of one Target share one slot. */
export type Target = string;

/** What the screen shows until the Host answers. A tap gives one in its own frame, so a start has no way to leave it out. */
export type Placeholder =
  /** The slot of the Pane a Split makes (D1). It stays until tmux answers, and the Pane replaces it. */
  | { kind: 'pane'; session: string; direction: 'right' | 'down' }
  /** The Window that New Window makes. */
  | { kind: 'window'; session: string }
  | { kind: 'row'; row: string; doing: string }
  | { kind: 'applied' };

/**
 * What a new start does while the Target has a Pending Action. `one-at-a-time`
 * ignores the tap, and an unsure one is checked, not started again. `newest-wins`
 * replaces it, and only the newest one's end shows.
 */
export type Policy = 'one-at-a-time' | 'newest-wins';

export type PendingAction<A> =
  | { kind: 'idle' }
  | { kind: 'pending'; target: Target; placeholder: Placeholder; step: HostWriteStep; since: number }
  | { kind: 'done'; answer: A }
  | { kind: 'failed'; reason: string; fields?: Readonly<Record<string, string>>; endedAt: number }
  | { kind: 'unsure'; reason: string };

/** The Pending Action that a Host Write's state is, with the Target and Placeholder it was started with. */
export function actionOf<A>(write: HostWrite, target: Target, placeholder: Placeholder, answer?: { value: A }): PendingAction<A> {
  switch (write.kind) {
    case 'idle':
      return answer ? { kind: 'done', answer: answer.value } : write;
    case 'running':
      return { kind: 'pending', target, placeholder, step: write.step, since: write.since };
    case 'failed':
    case 'unsure':
      return write;
  }
}

/** Whether the Target waits for an end: a sheet that holds a Pending Action keeps its form shut, and a failed one is open again. */
export function holds(action: Pick<PendingAction<unknown>, 'kind'>): boolean {
  return action.kind === 'pending' || action.kind === 'unsure';
}

/** What a Pending Action tells once its sheet is closed (D2 B, N2): the write's own words. */
export interface LeftEnd {
  title: string;
  reason?: string;
  /** Edit again fits only a refusal: the Host made nothing, so the form can be sent again. */
  refused: boolean;
}

/**
 * The Event of an end that came after its sheet was closed, or null when the
 * write has nothing to say: it did not end, or it ended done with no words.
 */
export function leftEnd(write: HostWrite, words: HostWriteWords): LeftEnd | null {
  switch (write.kind) {
    case 'idle':
      return words.done === undefined ? null : { title: words.done, refused: false };
    case 'failed':
      return { title: words.failed ?? 'Could not save', reason: write.reason, refused: true };
    case 'unsure':
      return { title: `${write.reason} ${words.mayHaveHappened}`, refused: false };
    case 'running':
      return null;
  }
}
