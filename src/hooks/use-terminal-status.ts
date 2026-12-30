import { useEffect, useRef, useState } from 'react';

import type { Cover, CoverAction } from '@/domain/cover';
import type { InlineNotice } from '@/domain/inline-notice';
import { outageNotice } from '@/domain/outage';
import { systemClock, type Timer } from '@/lib/clock';
import { GRACE_MS, linkWait, type Link } from '@/tmux/link-watch';

import { useOutage } from './use-outage';

export function useTerminalStatus(hostId: string | undefined, hostName: string, link: Link | undefined,
  cover: Cover, act: (action: CoverAction) => void, waiting: boolean): InlineNotice | undefined {
  const wait = link && hostId ? linkWait(hostId, link) : null;
  const outage = useOutage(wait);
  const [attempt, setAttempt] = useState<{ hostId?: string; since: number; slow: boolean; minimum: boolean } | null>(null);
  const active = useRef(false);
  const timers = useRef<Timer[]>([]);
  useEffect(() => () => {
    for (const timer of timers.current) systemClock.cancel(timer);
    active.current = false;
  }, [hostId]);
  const trying = attempt && hostId === attempt.hostId && (attempt.minimum || (link && 'retryAt' in link && link.retryAt <= systemClock.now()));
  if (attempt && !trying) setAttempt(null);
  const retry = () => {
    if (active.current || trying) return;
    active.current = true;
    const since = systemClock.now();
    setAttempt({ hostId, since, slow: false, minimum: true });
    timers.current.forEach(systemClock.cancel);
    timers.current = [
      systemClock.after(1000, () => {
        active.current = false;
        setAttempt((last) => last && { ...last, minimum: false });
      }),
      systemClock.after(8000, () => setAttempt((last) => last && { ...last, slow: true })),
    ];
    act('reconnect');
  };
  if (cover.kind === 'connection-screen') return;
  const says = cover.kind === 'content' ? cover.says : null;
  const failure = says?.kind === 'failure' ? says.failure : null;
  if (failure?.stop === 'session-ended') return { kind: 'note', text: 'Ended' };
  if (failure?.stop === 'key-changed') {
    return { kind: 'problem', key: 'key', text: 'Read only', at: 0, more: { title: failure.title, actions: [] } };
  }
  if (trying && attempt) return { kind: 'busy', key: 'retry', since: attempt.since, text: attempt.slow ? 'Still trying…' : 'Trying now…' };
  if (outage && (wait?.refused || waiting || systemClock.now() - outage.since >= GRACE_MS)) {
    const edit = outage.cause.kind === 'sign-in' || outage.cause.kind === 'tmux';
    const action = edit ? { id: 'edit-host', label: 'Edit Host', onPress: () => act('edit-host') }
      : { id: 'try-now', label: 'Try now', onPress: retry };
    const line = outageNotice(outage, hostName, [], 'session');
    if (line.kind !== 'problem') return line;
    return { ...line, more: { ...line.more, actions: [action] } };
  }
  if (failure) {
    return { kind: 'problem', key: failure.stop, text: 'No answer · Try now', at: 0,
      more: { title: failure.title, actions: [{ id: 'try-now', label: 'Try now', onPress: retry }] } };
  }
  if (says?.kind === 'busy') return { kind: 'busy', key: 'busy', since: systemClock.now(), text: says.label };
  if (wait && waiting) return { kind: 'busy', key: 'link', since: wait.since, text: 'Reconnecting' };
}
