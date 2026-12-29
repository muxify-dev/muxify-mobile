import type { DisconnectKind } from './disconnect-reason';
import {
  BACKOFF_MS,
  GRACE_MS,
  linkNotice,
  linkWait,
  nextTryAt,
  onEnd,
  retries,
  retryNow,
  UP,
  type Link,
} from './link-watch';

const lost = { kind: 'transport-lost', detail: 'gone' } as const;
const unreachable = { kind: 'host-unreachable', detail: 'no answer' } as const;
const ask = { host: 'Dev Host', onTryNow: () => {} };

/**
 * One outage: the link is lost at 0 and every try fails until `backAt` ms.
 * Gives the time of each try and the Links, and whether a notice showed at any
 * sampled time before the link came back.
 */
function outage(backAt: number, reason = lost, actionWaits = false) {
  const tries: number[] = [];
  let link: Link = onEnd(UP, reason, 0, 0.5);
  const sampled: { at: number; shown: boolean }[] = [];
  for (let now = 0; now < backAt; now += 100) {
    const due = nextTryAt(link);
    if (due !== null && due <= now) {
      tries.push(now);
      if (now >= backAt) link = UP;
      else link = onEnd(link, reason, now, 0.5);
    }
    sampled.push({ at: now, shown: linkNotice(link, now, actionWaits, ask) !== null });
  }
  return { tries, sampled, link };
}

describe('the Link Watch', () => {
  it('says nothing for a drop shorter than the Grace Time, and a Wait after it', () => {
    const table: [outageMs: number, firstNoticeAt: number | null][] = [
      [3_000, null],
      [6_000, null],
      [9_900, null],
      [12_000, GRACE_MS],
      [25_000, GRACE_MS],
    ];
    for (const [backAt, firstNoticeAt] of table) {
      const shown = outage(backAt).sampled.find(({ shown: isShown }) => isShown);
      expect(shown?.at ?? null).toBe(firstNoticeAt);
    }
  });

  it('tries at once, then after 1, 2, 5, 10 and 30 s, and every 30 s', () => {
    const { tries } = outage(200_000);
    const gaps = tries.slice(1).map((at, index) => at - tries[index]);
    expect(gaps.slice(0, 6)).toEqual([...BACKOFF_MS.slice(1), BACKOFF_MS.at(-1)!]);
    expect(gaps.slice(5).every((gap) => gap === 30_000)).toBe(true);
    expect(tries[0]).toBe(0);
  });

  it('puts jitter on the repeating wait only, within its bounds', () => {
    let link = onEnd(UP, lost, 0, 0);
    for (let each = 0; each < 4; each += 1) link = onEnd(link, lost, 0, 0);
    // The fifth end is still on a fixed wait; the sixth repeats the last one.
    expect(nextTryAt(link)).toBe(BACKOFF_MS[4]);
    link = onEnd(link, lost, 0, 0);
    expect(nextTryAt(link)).toBe(Math.round(30_000 * (1 - 0.2)));
    link = onEnd(link, lost, 0, 0.999);
    expect(nextTryAt(link)).toBeLessThanOrEqual(Math.round(30_000 * (1 + 0.2)));
    expect(nextTryAt(link)).toBeGreaterThan(30_000);
  });

  it('keeps when the loss began across the tries, and turns down once the Grace Time has passed', () => {
    let link = onEnd(UP, lost, 100, 0.5);
    expect(link).toMatchObject({ kind: 'suspect', since: 100, tries: 0 });
    link = onEnd(link, lost, 5_000, 0.5);
    expect(link).toMatchObject({ kind: 'suspect', since: 100, tries: 1 });
    link = onEnd(link, lost, 10_100, 0.5);
    expect(link).toMatchObject({ kind: 'down', since: 100, tries: 2 });
  });

  it('stops at an ending that a retry cannot fix, and it is the only one that stops', () => {
    const kinds: DisconnectKind[] = [
      'transport-lost', 'host-unreachable', 'authentication', 'host-key', 'tmux-unavailable', 'session-ended', 'user-closed', 'unknown',
    ];
    expect(kinds.filter((kind) => retries({ kind, detail: '' }))).toEqual(['transport-lost', 'host-unreachable']);
    const refused = onEnd(onEnd(UP, lost, 0), { kind: 'authentication', detail: 'no' }, 500);
    expect(refused).toEqual({ kind: 'refused', since: 0, reason: { kind: 'authentication', detail: 'no' } });
    expect(nextTryAt(refused)).toBeNull();
    expect(linkNotice(refused, 60_000, true, ask)).toBeNull();
  });

  it('shows a Wait at once for an action that waits, inside the Grace Time, and nothing when the link is up', () => {
    const suspect = onEnd(UP, unreachable, 0);
    expect(linkNotice(suspect, 1_000, false, ask)).toBeNull();
    expect(linkNotice(suspect, 1_000, true, ask)).toMatchObject({ kind: 'busy', text: 'Reconnecting' });
    expect(linkNotice(UP, 1_000, true, ask)).toBeNull();
  });

  it('counts its Wait from the loss of the link, also after Try now', () => {
    const down = onEnd(onEnd(UP, lost, 100), lost, 12_000);
    expect(linkNotice(down, 12_000, false, ask)).toMatchObject({ kind: 'busy', since: 100 });
    expect(linkNotice(retryNow(down, 15_000), 15_000, false, ask)).toMatchObject({ kind: 'busy', since: 100 });
  });

  it('changes the title at each stage and offers Try now only at the last one', () => {
    const link = retryNow(onEnd(UP, lost, 700), 15_000);
    expect(linkNotice(link, 18_700, false, ask)).toMatchObject({ kind: 'busy', text: 'Host not answering' });
    const retry = linkNotice(link, 60_700, false, ask);
    expect(retry).toMatchObject({ kind: 'problem', text: 'No answer · Try now' });
    expect(retry?.kind === 'problem' && retry.more.actions[0]?.onPress).toBe(ask.onTryNow);
  });

  it('tries at once, then after 1, 2, 5, 10 and 30 s, and every 30 s', () => {
    const { tries } = outage(200_000);
    const gaps = tries.slice(1).map((at, index) => at - tries[index]);
    expect(gaps.slice(0, 6)).toEqual([...BACKOFF_MS.slice(1), BACKOFF_MS.at(-1)!]);
    expect(gaps.slice(5).every((gap) => gap === 30_000)).toBe(true);
    expect(tries[0]).toBe(0);
  });

  it('puts jitter on the repeating wait only, within its bounds', () => {
    let link = onEnd(UP, lost, 0, 0);
    for (let each = 0; each < 4; each += 1) link = onEnd(link, lost, 0, 0);
    // The fifth end is still on a fixed wait; the sixth repeats the last one.
    expect(nextTryAt(link)).toBe(BACKOFF_MS[4]);
    link = onEnd(link, lost, 0, 0);
    expect(nextTryAt(link)).toBe(Math.round(30_000 * (1 - 0.2)));
    link = onEnd(link, lost, 0, 0.999);
    expect(nextTryAt(link)).toBeLessThanOrEqual(Math.round(30_000 * (1 + 0.2)));
    expect(nextTryAt(link)).toBeGreaterThan(30_000);
  });

  it('keeps when the loss began across the tries, and turns down once the Grace Time has passed', () => {
    let link = onEnd(UP, lost, 100, 0.5);
    expect(link).toMatchObject({ kind: 'suspect', since: 100, tries: 0 });
    link = onEnd(link, lost, 5_000, 0.5);
    expect(link).toMatchObject({ kind: 'suspect', since: 100, tries: 1 });
    link = onEnd(link, lost, 10_100, 0.5);
    expect(link).toMatchObject({ kind: 'down', since: 100, tries: 2 });
  });

  it('stops at an ending that a retry cannot fix, and it is the only one that stops', () => {
    const kinds: DisconnectKind[] = [
      'transport-lost', 'host-unreachable', 'authentication', 'host-key', 'tmux-unavailable', 'session-ended', 'user-closed', 'unknown',
    ];
    expect(kinds.filter((kind) => retries({ kind, detail: '' }))).toEqual(['transport-lost', 'host-unreachable']);
    const refused = onEnd(onEnd(UP, lost, 0), { kind: 'authentication', detail: 'no' }, 500);
    expect(refused).toEqual({ kind: 'refused', since: 0, reason: { kind: 'authentication', detail: 'no' } });
    expect(nextTryAt(refused)).toBeNull();
    expect(linkNotice(refused, 60_000, true, ask)).toBeNull();
  });

  it('shows a Wait at once for an action that waits, inside the Grace Time, and nothing when the link is up', () => {
    const suspect = onEnd(UP, unreachable, 0);
    expect(linkNotice(suspect, 1_000, false, ask)).toBeNull();
    expect(linkNotice(suspect, 1_000, true, ask)).toMatchObject({ kind: 'busy', text: 'Reconnecting' });
    expect(linkNotice(UP, 1_000, true, ask)).toBeNull();
  });

  it('counts its Wait from the loss of the link, also after Try now', () => {
    const down = onEnd(onEnd(UP, lost, 100), lost, 12_000);
    expect(linkNotice(down, 12_000, false, ask)).toMatchObject({ kind: 'busy', since: 100 });
    expect(linkNotice(retryNow(down, 15_000), 15_000, false, ask)).toMatchObject({ kind: 'busy', since: 100 });
  });

  it('names the Host in the note after the Grace Time, even after Try now', () => {
    const link = retryNow(onEnd(UP, lost, 700), 15_000);
    const notice = linkNotice(link, 18_700, false, ask)!;
    expect(noticeWords(notice, 18_700).body).toBe('Dev Host does not answer. Trying again.');
    expect(noticeWords(notice, 60_700).body).toBe('Still no answer. Check that Dev Host is on and that this phone is online.');
  });

  it('offers Try now on its Wait', () => {
    const notice = linkNotice(onEnd(UP, lost, 0), GRACE_MS, false, ask);
    expect(notice?.kind === 'wait' ? notice.actions?.map((action) => action.label) : null).toEqual(['Try now']);
  });

  it('tries at once and keeps the notice visible on a tap', () => {
    const down = onEnd(onEnd(onEnd(UP, lost, 0), lost, 9_000), lost, 12_000);
    expect(down.kind).toBe('down');
    expect(retryNow(down, 50_000)).toMatchObject({ kind: 'down', tries: 0, retryAt: 50_000 });
    expect(retryNow(UP, 1)).toBe(UP);
  });
});

it('keeps the first loss across retries and excludes a changed key or an ended Session', () => {
  const dropped = onEnd(UP, lost, 80);
  const retry = retryNow(onEnd(dropped, lost, 12_000), 20_000);
  expect(linkWait('dev', retry)).toEqual({ hostId: 'dev', since: 80, cause: { kind: 'host' }, refused: false });
  expect(linkWait('dev', UP)).toBeNull();
  const refused = (kind: DisconnectKind) => linkWait('dev', onEnd(retry, { kind, detail: '' }, 22_000));
  expect(refused('authentication')).toMatchObject({ cause: { kind: 'sign-in' }, refused: true, since: 80 });
  expect(refused('tmux-unavailable')).toMatchObject({ cause: { kind: 'tmux' }, refused: true });
  expect(refused('host-key')).toBeNull();
  expect(refused('session-ended')).toBeNull();
});
