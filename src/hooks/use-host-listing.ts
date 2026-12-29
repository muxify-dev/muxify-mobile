import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { answered, asking, hostProblem, refused, UNASKED, type Listing } from '@/domain/host-listing';
import type { TryStep } from '@/domain/host-header';
import type { OutageWait } from '@/domain/outage';
import { pacedSteps } from '@/domain/paced-steps';
import { hostProblemNotice, type ScreenNotice } from '@/domain/screen-notice';
import { useOutage } from '@/hooks/use-outage';
import { systemClock } from '@/lib/clock';
import type { LiveListing } from '@/ssh/host-listing-feed';
import { HostProblem } from '@/ssh/failures';
import type { LiveListing } from '@/ssh/host-listing-feed';
import { deviceHostStore } from '@/storage/device-store';
import { execCommandRunner } from '@/tmux/exec-runner';
import { useLastServed } from '@/topics/last-served';
import { describeConnectionFailure, type DisconnectReason } from '@/tmux/disconnect-reason';
import { graceEndsAt, linkWait, nextTryAt, onEnd, retries, retryNow, UP, type Link } from '@/tmux/link-watch';
import { appConnections } from '@/tmux/ssh-connection';
import { TmuxClient } from '@/tmux/tmux-client';
import { freshness, lastSnapshot, liveReading, withHostCli, type Freshness, type HostTopics } from '@/topics/host-topics';
import { findEnabledHost } from '@/storage/records';

/** The screens' own voice in the Log: what the Host answered when asked. */
const say = speakingAs(deviceLog(), 'host');

/**
 * The Host Screen's account of one Host: the Listing that its Host Server
 * pushes, drawn as it arrives. Nothing is read on focus or after a write: the
 * push brings the change.
 *
 * While the screen is focused it holds the Host's Connection, as an Attach
 * does, so its Host Server stays and the Listing stays live. Leaving it starts
 * the idle minute. A Connection that closes while the screen is focused, such
 * as one a return from the background drops, is held again.
 *
 * In Sessions only, and while the Host CLI install puts a first `muxify` on
 * the Host, tmux lists the Sessions as it did before the Host Server, on
 * focus and when that state begins.
 *
 * A Host that cannot be used leaves its Host Problem in the Connections,
 * which `problem` is. The screen holds the Connection again when any use
 * reaches the Host and clears it. A Host that did not answer is also held
 * again when the app comes back to the foreground, and after each wait of
 * the Link Watch's Backoff. Home shows the Outage after 8 s (ADR 0090).
 *
 * With `held` false the screen is as if unfocused: it holds no Connection and
 * reads nothing, and the Listing saved from the last run is what it shows.
 *
 * `retry` holds the Connection again after it could not be held, and lists the
 * Sessions again. `retrying` is true from its tap until the hold ends, and a
 * second tap meanwhile does nothing. `trying` is what the header shows of the
 * try, at a pace a person reads (`pacedSteps`): each step of the dial, then
 * the Topics being read, until the try ends. `lastTry` is when a try that
 * failed ended, for "just now".
 */
export function useHostListing(hostId: string, held = true) {
  const [failure, setFailure] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Listing>(UNASKED);
  const [hostName, setHostName] = useState('this Host');
  const [holdSince, setHoldSince] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** What the Link Watch says of the Host: the tries in a row that it did not answer, and since when. */
  const watch = useRef<Link>(UP);
  const [link, setLink] = useState<Link>(UP);
  const watching = (next: Link) => {
    watch.current = next;
    setLink(next);
  };
  // The Host Problem of a Host that is only suspect waits for the Grace Time to end, and then draws.
  const [, setGraceEnded] = useState(0);
  const graceEnd = graceEndsAt(link);
  useEffect(() => {
    if (graceEnd === null) return;
    const timer = systemClock.after(Math.max(0, graceEnd - systemClock.now()), () => setGraceEnded((count) => count + 1));
    return () => systemClock.cancel(timer);
  }, [graceEnd]);
  const quiet = graceEnd !== null && systemClock.now() < graceEnd;
  // From the tap on Try again until the hold it starts ends, so the row says at once that it tries again.
  const [retrying, setRetrying] = useState(false);
  const { live, last, listing, topics, problem } = useLiveReading(hostId, { sessions, failure, host: hostName, quiet });

  const [trying, setTrying] = useState<TryStep | null>(null);
  const [stillTrying, setStillTrying] = useState(false);
  const active = trying !== null;
  useEffect(() => {
    if (!active) return;
    const timer = systemClock.after(8000, () => setStillTrying(true));
    return () => systemClock.cancel(timer);
  }, [active]);
  const [lastTry, setLastTry] = useState<number | null>(null);
  /** The hold succeeded and the try waits for the Listing. */
  const [reading, setReading] = useState(false);
  const [pacer] = useState(() => pacedSteps<TryStep, { failed: boolean }>(systemClock, (shown) => {
    if (shown.kind === 'trying') {
      setTrying(shown.step);
      return;
    }
    setStillTrying(false);
    setTrying(null);
    setLastTry(shown.result.failed ? systemClock.now() : null);
  }));
  const endTry = (failed: boolean) => {
    setReading(false);
    pacer.end({ failed });
  };
  useEffect(() => () => pacer.stop(), [pacer]);
  // The Listing that answers the held Connection ends the try. Idle after the end, so a later render ends nothing.
  useEffect(() => {
    if (reading && topics.kind !== 'loading') pacer.end({ failed: topics.kind === 'failed' || topics.kind === 'host-problem' });
  });

  // Home's collapsed section is on screen and reads what it has, but holds no Connection.
  const focused = useIsFocused() && held;
  const closed = live?.server.kind === 'closed';
  // `closed` and `attempt` are here to hold the Connection again.
  useEffect(() => {
    if (!focused) return;
    let release: (() => void) | null = null;
    const stops: (() => void)[] = [];
    let left = false;
    void (async () => {
      const host = findEnabledHost(await deviceHostStore().load(), hostId);
      if (left) return;
      if (!host) {
        setFailure('This Host is no longer saved.');
        setRetrying(false);
        endTry(true);
        return;
      }
      setHostName(host.displayName);
      try {
        const held = await appConnections().hold(host, {
          progress: (step) => pacer.step(step),
          onWaiting: (since) => { if (!left) setHoldSince((first) => first ?? since); },
        }).finally(() => { if (!left) setRetrying(false); });
        if (left) held();
        else {
          release = held;
          watching(UP);
          setHoldSince(null);
          setFailure(null);
          setReading(true);
          pacer.step('reading');
        }
      } catch (error) {
        const message = describeConnectionFailure(error);
        say(`${host.displayName} could not be reached: ${message}`);
        if (left) return;
        endTry(true);
        if (!(error instanceof HostProblem)) {
          setHoldSince(null);
          setFailure(message);
          return;
        }
        setFailure(null);
        const connections = appConnections();
        const again = () => setAttempt((count) => count + 1);
        stops.push(connections.subscribeProblem((which) => {
          if (which === hostId && connections.problem(hostId) === null) again();
        }));
        // A Host that did not answer can come back by itself; one that refused the sign-in or the key cannot.
        if (!retries(error.reason)) {
          watching(onEnd(watch.current, error.reason, systemClock.now()));
          return;
        }
        const next = onEnd(watch.current, error.reason, systemClock.now(), Math.random());
        watching(next);
        const timer = systemClock.after(Math.max(0, (nextTryAt(next) ?? 0) - systemClock.now()), again);
        stops.push(() => systemClock.cancel(timer));
        stops.push(connections.subscribeLifecycle((phase) => {
          if (phase !== 'active') return;
          watching(onEnd(UP, error.reason, systemClock.now()));
          again();
        }));
      }
    })();
    return () => {
      left = true;
      release?.();
      for (const stop of stops) stop();
    };
  }, [focused, hostId, closed, attempt]);

  // The next fallback must start from the latest push, even if tmux
  // answered an earlier fallback on this screen.
  const [lastPush, setLastPush] = useState(live?.received);
  if (live?.received && live.received !== lastPush) {
    setLastPush(live.received);
    setSessions(UNASKED);
  }
  const fallback = live?.server.kind === 'sessions-only' || live?.server.kind === 'installing';
  useEffect(() => {
    if (!focused || !fallback) return;
    let left = false;
    void (async () => {
      setSessions(asking);
      const host = findEnabledHost(await deviceHostStore().load(), hostId);
      if (!host) {
        if (!left) setSessions(refused('This Host is no longer saved.'));
        return;
      }
      try {
        // A Host with no tmux server is a Host with no Sessions, which the
        // client already forgives: it must not read as a failure here.
        const listed = await appConnections().read(host, (transport) =>
          new TmuxClient(execCommandRunner(transport, host.tmuxExecutablePath)).listSessions());
        say(`${host.displayName} listed ${listed.length} Sessions`);
        if (!left) setSessions(answered(listed));
      } catch (error) {
        const message = describeConnectionFailure(error);
        say(`${host.displayName} refused the listing: ${message}`);
        if (!left) setSessions((previous) => error instanceof HostProblem ? hostProblem(previous) : refused(message, previous));
      }
    })();
    return () => {
      left = true;
    };
  }, [focused, hostId, fallback, attempt]);

  const retry = useCallback(() => {
    if (!pacer.start('connecting')) return;
    setRetrying(true);
    setReading(false);
    watching(retryNow(watch.current, systemClock.now()));
    setAttempt((count) => count + 1);
  }, [pacer]);
  const wait = focused ? listingWait(hostId, link, holdSince, live) : null;
  const installing = topics.kind === 'installing' || topics.kind === 'updating';
  const outage = useOutage(installing && wait?.cause.kind === 'host-server' ? { ...wait, refused: false } : wait);
  return {
    outage,
    retryText: active ? (stillTrying ? 'Still trying…' : 'Trying now…') : null,
    listing,
    topics,
    freshness: useFreshness(topics),
    /** Without a Host Server or a saved Board, only Sessions are available. */
    sessionsOnly: live?.server.kind === 'sessions-only' && lastSnapshot(topics) === null,
    hostRanksGoTo: last?.received.goTo === true,
    /** The Host declared `topic-windows`: New Window in… opens a Window of a Topic in a folder. */
    topicWindows: last?.received.topicWindows === true,
    problem,
    /** The Link Watch has the Host as suspect and the Grace Time has not ended: the Host's status says nothing (R9). */
    quiet,
    retry,
    retrying,
    trying,
    lastTry,
  };
}

/** The first dial can itself be slow. Its clock survives a restart of the Backoff. */
export function listingWait(hostId: string, link: Link, holdSince: number | null, live: LiveListing | null): OutageWait | null {
  const loss = linkWait(hostId, link);
  if (loss) return { ...loss, since: holdSince ?? loss.since };
  if (link.kind === 'refused') return null;
  if (holdSince !== null) return { hostId, cause: { kind: 'host' }, since: holdSince, refused: false };
  const asked = live?.doubt?.asked;
  if (asked == null) return null;
  return { hostId, cause: { kind: 'host-server' }, since: asked, refused: live?.server.kind === 'sessions-only' };
}

/**
 * The Listing and Topics that the Host Server of the Host's Connection pushes,
 * as `liveReading` draws them with what the screen read itself: `sessions`
 * from tmux, for Sessions only and while the Host CLI install puts a first
 * `muxify` on the Host, and `failure`, a Connection that could not be had.
 * The latest push stays until the next Connection's first push; before any
 * push of this run, the Listing saved from the last run stands in for it. The Topics
 * say where the Host CLI install stands. A Host Problem stands in for both,
 * and `problem` says why.
 */
export function useLiveReading(hostId: string, read: { sessions: Listing; failure: string | null; host: string; quiet?: boolean }) {
  const connections = appConnections();
  const { live, last } = useLastServed(hostId);
  const hostCli = useSyncExternalStore(
    useCallback((changed: () => void) => connections.subscribeHostCli(changed), [connections]),
    () => connections.hostCli(hostId),
  );
  const raw = useHostProblem(hostId);
  // A Host Problem inside the Grace Time shows nothing: the Link Watch has not said that the link is down (R9).
  const problem = read.quiet === true ? null : raw;
  const reading = liveReading({ live, last, sessions: read.sessions, failure: read.failure, host: read.host, problem: problem !== null });
  return { live, last, listing: reading.listing, topics: withHostCli(reading.topics, hostCli), problem };
}

/** What Move to Topic says while it has no Topics to list: a wait, or the Host Problem with Try again. */
export function topicsReadNotice(key: string, listing: Pick<ReturnType<typeof useHostListing>, 'topics' | 'problem' | 'retry' | 'retrying'>): ScreenNotice {
  const { topics: read, problem, retry, retrying } = listing;
  return read.kind === 'failed' || read.kind === 'host-problem'
    ? hostProblemNotice({ key, title: read.kind === 'failed' ? read.error : problem?.detail ?? 'The Host could not be used.', reason: null, retrying, onRetry: retry })
    : { kind: 'wait', key, title: 'Reading Topics…' };
}

/**
 * How fresh the Topics on screen are, now. A `quiet` wait draws again at its
 * `until`, when an update still on its way turns into "Updating…".
 *
 * The time is state that the wait's timer moves on, not a clock read in the
 * render: the React Compiler keeps a render's result while its inputs stay
 * the same, so a clock read there would keep the first answer. A timer may
 * fire a little early, so it moves the time at least to `until`.
 */
function useFreshness(topics: HostTopics): Freshness {
  const [now, setNow] = useState(() => systemClock.now());
  const shown = freshness(topics, now);
  const until = shown.kind === 'quiet' ? shown.until : null;
  useEffect(() => {
    if (until === null) return;
    const timer = systemClock.after(until - systemClock.now(), () => setNow(Math.max(until, systemClock.now())));
    return () => systemClock.cancel(timer);
  }, [until]);
  return shown;
}

/** The Host Problem of one Host, as it changes: why the phone could not use it, or null. */
export function useHostProblem(hostId: string): DisconnectReason | null {
  const connections = appConnections();
  return useSyncExternalStore(
    useCallback((changed: () => void) => connections.subscribeProblem((which) => {
      if (which === hostId) changed();
    }), [connections, hostId]),
    () => connections.problem(hostId),
  );
}
