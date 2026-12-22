/**
 * The Link Watch (CONTEXT.md): the one rule for when to try a lost link again
 * and what to tell. It only decides. It reads no clock and does no I/O: the
 * Attach, Home and the Title Sheet pass in `now`, run the tries it schedules
 * and draw the notice it gives (R9).
 *
 * A link that is lost goes through four states. `suspect` retries in silence
 * for the Grace Time, so a drop shorter than it shows nothing. `down` is
 * still retried, and says so with a small Wait. `refused` is an ending that a
 * retry cannot fix, and it is the only one that stops the retries and shows
 * a Blocker (which the Cover words, with its reason).
 */
import type { NoticeAction, ScreenNotice } from '@/domain/screen-notice';

import type { DisconnectReason } from './disconnect-reason';

/** How long a lost link stays quiet (D6). */
export const GRACE_MS = 10_000;

/** The waits before each try, in order: at once, then these; the last one repeats, with jitter (N5). */
export const BACKOFF_MS = [0, 1_000, 2_000, 5_000, 10_000, 30_000] as const;

/** The repeating wait varies by up to this much each way, so many phones do not dial a Host together. */
export const JITTER = 0.2;

export type Link =
  | { kind: 'up' }
  /** `tries` are the tries made since the loss; `retryAt` is when the next one is due. */
  | { kind: 'suspect'; since: number; tries: number; retryAt: number }
  | { kind: 'down'; since: number; tries: number; retryAt: number }
  | { kind: 'refused'; reason: DisconnectReason };

export const UP: Link = { kind: 'up' };

/**
 * Whether a retry could possibly work. A lost transport and a Host that did
 * not answer pass with time. A refused credential, a Host key, a missing
 * tmux, an ended Session and a close the user asked for would be reproduced
 * exactly, and a Muxify that loops against a Host that refuses is worse than
 * one that stops and says why.
 */
export function retries(reason: DisconnectReason): boolean {
  return reason.kind === 'transport-lost' || reason.kind === 'host-unreachable';
}

/**
 * The wait before the try that follows `tries` tries. `luck` is a number in
 * [0, 1) that the caller draws, so this stays pure; only the repeating wait uses it.
 */
function waitAfter(tries: number, luck: number): number {
  const last = BACKOFF_MS.length - 1;
  const wait = BACKOFF_MS[Math.min(tries, last)];
  return tries < last ? wait : Math.round(wait * (1 - JITTER + 2 * JITTER * luck));
}

/** The Link after a Connection or a try ended with `reason`. */
export function onEnd(link: Link, reason: DisconnectReason, now: number, luck = 0.5): Link {
  if (!retries(reason)) return { kind: 'refused', reason };
  const lost = link.kind === 'suspect' || link.kind === 'down';
  const since = lost ? link.since : now;
  const tries = lost ? link.tries + 1 : 0;
  return { kind: now - since >= GRACE_MS ? 'down' : 'suspect', since, tries, retryAt: now + waitAfter(tries, luck) };
}

/** The user said try now, or the app came back to the foreground: a try at once, and the waits and the Grace Time start over. */
export function retryNow(link: Link, now: number): Link {
  if (link.kind === 'up') return link;
  return { kind: 'suspect', since: now, tries: 0, retryAt: now };
}

/** When the next try is due, or null: the link is up, or only the user can try. */
export function nextTryAt(link: Link): number | null {
  return link.kind === 'suspect' || link.kind === 'down' ? link.retryAt : null;
}

/** When the Grace Time of a lost link ends, so its notice can show; null when it has no more to wait for. */
export function graceEndsAt(link: Link): number | null {
  return link.kind === 'suspect' ? link.since + GRACE_MS : null;
}

/**
 * What a screen tells of the link, or null for nothing. A short drop shows
 * nothing: a `suspect` link says nothing until the Grace Time has passed, unless
 * `actionWaits` (something the user did waits for the link), which shows the
 * Wait at once. A Refused link says nothing here: its Blocker is the Cover's, with the reason.
 */
export function linkNotice(
  link: Link,
  now: number,
  actionWaits: boolean,
  { host, onTryNow }: { host: string; onTryNow: () => void },
): ScreenNotice | null {
  switch (link.kind) {
    case 'up':
    case 'refused':
      return null;
    case 'suspect':
      if (!actionWaits && now < link.since + GRACE_MS) return null;
      return wait(host, onTryNow);
    case 'down':
      return wait(host, onTryNow);
  }
}

function wait(host: string, onTryNow: () => void): ScreenNotice {
  const tryNow: NoticeAction = { id: 'try-now', label: 'Try now', onPress: onTryNow, testID: 'try-now' };
  return { kind: 'wait', key: 'link', title: `Reconnecting to ${host}`, actions: [tryNow] };
}
