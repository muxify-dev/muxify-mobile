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
import type { OutageWait } from '@/domain/outage';
import type { NoticeAction, ScreenNotice } from '@/domain/screen-notice';

import type { DisconnectReason } from './disconnect-reason';

import { createPaneLink, type PaneLink } from '@/tmux/native-control';

const initial = createPaneLink();
const limits: { grace: number; ask: number; report: number; replace: number[]; delays: number[] } =
  JSON.parse(initial.step(initial, JSON.stringify({ event: 'limits' })));

export const GRACE_MS = limits.grace;
export const BACKOFF_MS = limits.delays;
export const ASK_MS = limits.ask;
export const REPORT_MS = limits.report;
export function replaceAfter(failures: number): number {
  return limits.replace[Math.min(failures, limits.replace.length - 1)];
}

export type Link =
  | { kind: 'up' }
  /** `tries` are the tries made since the loss; `retryAt` is when the next one is due. */
  | { kind: 'suspect'; since: number; tries: number; retryAt: number }
  | { kind: 'down'; since: number; tries: number; retryAt: number }
  | { kind: 'refused'; since: number; reason: DisconnectReason };

export const UP: Link = { kind: 'up' };

// Keep native objects out of the screen state. Each transition copies its predecessor.
const snapshots = new WeakMap<Link, PaneLink>();

function advance(link: Link, event: string, now: number, luck = 0.5, reason?: DisconnectReason): Link {
  const watch = createPaneLink();
  const next = JSON.parse(watch.step(snapshots.get(link) ?? initial, JSON.stringify({ event, now, luck })));
  const lost = link.kind === 'suspect' || link.kind === 'down';
  let state: Link;
  if (next.kind === 'refused' && reason) state = { kind: 'refused', since: lost ? link.since : now, reason };
  else if (next.kind === 'up') return UP;
  else state = {
    kind: next.kind,
    since: lost ? link.since : now,
    tries: lost && event !== 'try' ? link.tries + 1 : 0,
    retryAt: next.retryAt,
  };
  snapshots.set(state, watch);
  return state;
}

// A changed key needs a safety decision. A Session that ended is a fact about that Session alone.
export function linkWait(hostId: string, link: Link): OutageWait | null {
  switch (link.kind) {
    case 'up':
      return null;
    case 'suspect':
    case 'down':
      return { hostId, cause: { kind: 'host' }, since: link.since, refused: false };
    case 'refused':
      switch (link.reason.kind) {
        case 'authentication': return { hostId, cause: { kind: 'sign-in' }, since: link.since, refused: true };
        case 'tmux-unavailable': return { hostId, cause: { kind: 'tmux' }, since: link.since, refused: true };
        default: return null;
      }
  }
}

export function retries(reason: DisconnectReason): boolean {
  return onEnd(UP, reason, 0).kind !== 'refused';
}

export function onEnd(link: Link, reason: DisconnectReason, now: number, luck = 0.5): Link {
  return advance(link, reason.kind, now, luck, reason);
}

export function retryNow(link: Link, now: number): Link {
  return advance(link, 'try', now);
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
      return wait(host, link.since, onTryNow);
    case 'down':
      return wait(host, link.since, onTryNow);
  }
}

function wait(host: string, since: number, onTryNow: () => void): ScreenNotice {
  const tryNow: NoticeAction = { id: 'try-now', label: 'Try now', onPress: onTryNow, testID: 'try-now' };
  return { kind: 'wait', key: 'link', title: `Reconnecting to ${host}`, since, retryingHost: host, actions: [tryNow] };
}
