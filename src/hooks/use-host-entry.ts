import type { AttachedTopic } from '@/tmux/attach';
import { TOPIC_GONE } from '@/topics/topic-detail';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionSheetIOS } from 'react-native';

import type { BoardSessionRow } from '@/domain/host-screen';
import { ended, IDLE, reached, send, type HostWrite } from '@/domain/host-write';
import { systemClock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import type { Host, PlaceTab } from '@/storage/records';
import { findEnabledHost } from '@/storage/records';
import { useAttachHolder, useOpenSession } from '@/tmux/attach-context';
import { captureAttachOrigin, type AttachOrigin } from '@/tmux/attach-holder';
import { beginPick, cancelPick as cancelCurrentPick, finishPick, waitingForLink, waitForLink } from '@/tmux/session-pick';
import { sessionSwitch } from '@/tmux/session-switch';
import { appConnections } from '@/tmux/ssh-connection';
import { sendCardOrder } from '@/topics/act-on-card';
import { cardKey } from '@/topics/board-card';
import { hasTopic, type BoardSessionId, type TopicId } from '@/topics/environment';
import { wakeBoardSession, type BoardSessionWake } from '@/topics/host-writes';
import { chooseTopicSession } from '@/topics/open-topic';
import { readTopic } from '@/topics/read-topic';
import { newRequestId } from '@/topics/request';
import { topicSeedParam, type TopicDetail } from '@/topics/topic-detail';
import type { TopicWrite } from '@/topics/topic-edit';
import { markTopicRead } from '@/topics/unread-on-visit';
import { WAKE_LABEL, type Wake } from '@/topics/wake-topic';

import { raiseCardWrite } from './use-card-writes';
import { endOfThrow } from './use-host-write';
import { useRaisedNotices } from './use-raised-notices';

interface EntryFeedback {
  isCurrent: () => boolean;
  onError: (error: unknown) => void;
}

/** The work of one entry. `again` is its Try again, for an end that it raises itself. */
type EntryWork = (delivery: Delivery, again: () => void) => Promise<void>;

/** How one entry runs. See `run`. */
interface RunOptions {
  /** What a failure's Try again runs in place of the same work. */
  retry?: EntryWork;
  feedback?: EntryFeedback;
  /** The plain Session whose row shows the spinner. */
  session?: string | null;
}

interface Delivery {
  origin: AttachOrigin;
  isCurrent: () => boolean;
}

/**
 * `onAttached` gets the Tab of the Place the Attach goes back to, when it has
 * one: the screen then shows the Terminal Screen and the Web View in one move.
 */
export function useHostEntry(hostId: string, onAttached: (tab: PlaceTab | null) => void, fromAttach = false) {
  const router = useRouter();
  const holder = useAttachHolder();
  const deliverSession = useOpenSession();
  // What is opening: the card by its `cardKey`, or a plain Session by its name, so the row tapped shows a spinner.
  const [entry, setEntry] = useState<{ since: number; card: string | null; session: string | null } | null>(null);
  const running = useRef<symbol | null>(null);
  const cancelPick = useRef<(() => void) | null>(null);
  // The failure of an entry: an Event on the screen that holds this hook, from `notices`.
  const { raise, notices } = useRaisedNotices('host-entry');
  const cancel = useCallback(() => cancelPick.current?.(), []);
  const focused = useRef(false);
  const focusRevision = useRef(0);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => {
      focused.current = false;
      cancelPick.current?.();
      cancelPick.current = null;
      focusRevision.current += 1;
      running.current = null;
      setEntry(null);
    };
  }, []));

  const attachTopic = useCallback(async (topic: TopicDetail, delivery: Delivery) => {
    const store = deviceHostStore();
    const [recent, place] = await Promise.all([store.recentSessionsFor(hostId), store.placeFor(hostId, { kind: 'topic', topicId: topic.id })]);
    if (!delivery.isCurrent()) return;
    const session = chooseTopicSession(topic, hostId, recent, place);
    if (!session) throw new Error('This Topic has no live Session. Return Home and read it again.');
    const restore = place?.session === session.name ? place : null;
    await deliverSession({ hostId, destination: { sessionName: session.name, topic: { id: topic.id, seed: topic }, restore },
      ...delivery });
    if (delivery.isCurrent()) onAttached(restore?.tab ?? null);
  }, [hostId, onAttached, deliverSession]);

  const readAndAttach = useCallback(async (id: TopicId, delivery: Delivery) => {
    const { attach, pick } = delivery.origin;
    if (attach?.hostId === hostId && pick && waitingForLink(attach.state())) {
      await waitForLink(attach, pick.signal);
      if (!delivery.isCurrent()) return;
    }
    const result = await readTopic(hostId, id);
    if (!delivery.isCurrent()) return;
    if (result.kind === 'failed') throw new Error(result.error);
    await attachTopic(result.topic, delivery);
  }, [hostId, attachTopic]);

  /**
   * Runs one entry. `card` is the card that shows the spinner, by its
   * `cardKey`, and the Topic it is, which the failure Event names. Null for a
   * plain Session.
   *
   * A failure's Try again runs the same work again, or `options.retry`. The
   * newest tap wins: it takes the spinner, and the entry it replaces stops at
   * its next step, as a Pending Action of `newest-wins` does.
   *
   * A Topic tapped on a list that was old may be gone from the Host by now. A
   * failure then says so, when the newest snapshot no longer has the Topic.
   */
  const run = useCallback(function run(
    card: { key: string; topic: TopicDetail | null } | null,
    work: EntryWork,
    options: RunOptions = {},
    earlyPick?: symbol,
  ): void {
    const title = card?.topic ? 'Could not open Topic' : 'Could not open Session';
    const againWith = (next: EntryWork) => function again(): void { run(card, next, options); };
    const { feedback, session = null } = options;
    if (!focused.current) {
      if (earlyPick) sessionSwitch(holder).cancel(earlyPick);
      return;
    }
    cancelPick.current?.();
    const origin = captureAttachOrigin(holder.current());
    const changesSession = origin.attach && session !== null && session !== origin.sessionName;
    const token = earlyPick ?? (fromAttach && changesSession ? sessionSwitch(holder).pick() : undefined);
    origin.tappedAt = (token && sessionSwitch(holder).snapshot().since) ?? systemClock.now();
    if (token) origin.switchToken = token;
    const pick = beginPick(holder);
    origin.pick = pick;
    const operation = Symbol();
    cancelPick.current = () => pick.abort();
    pick.signal.addEventListener('abort', () => {
      if (token) sessionSwitch(holder).cancel(token);
      if (running.current === operation) {
        running.current = null;
        cancelPick.current = null;
        setEntry(null);
      }
    });
    const revision = focusRevision.current;
    running.current = operation;
    const isCurrent = () => focused.current && focusRevision.current === revision && running.current === operation && (feedback?.isCurrent() ?? true);
    const delivery = { origin, isCurrent };
    setEntry({ since: origin.tappedAt, card: card?.key ?? null, session });
    void work(delivery, againWith(work)).catch((error) => {
      if (token) sessionSwitch(holder).cancel(token);
      if (!isCurrent()) return;
      if (feedback) { feedback.onError(error); return; }
      const row = card?.key ?? (session === null ? undefined : `session:${session}`);
      const newest = appConnections().listing(hostId)?.received?.snapshot;
      if (card?.topic && newest && !hasTopic(newest, card.topic.id)) {
        raise.fail({ row, title: 'Could not open Topic', reason: `${card.topic.label} was closed on the Mac.` });
        return;
      }
      raise.fail({ row, title, reason: describeError(error), tryAgain: againWith(options.retry ?? work) });
    }).finally(() => {
      finishPick(holder, pick);
      if (running.current !== operation) return;
      cancelPick.current = null;
      running.current = null;
      setEntry(null);
    });
  }, [holder, hostId, raise, fromAttach]);

  /** The action sheet of a tap on a Dormant card: Reopen, Start Fresh or Cancel. A screen left meanwhile hears nothing. */
  const askWake = useCallback((title: string, message: string, onWake: (wake: Wake) => void) => {
    const revision = focusRevision.current;
    ActionSheetIOS.showActionSheetWithOptions({
      title, message, options: [WAKE_LABEL.reopen, WAKE_LABEL['start-fresh'], 'Cancel'], cancelButtonIndex: 2,
    }, (index) => {
      if (!focused.current || focusRevision.current !== revision) return;
      const wake: Wake | undefined = index === 0 ? 'reopen' : index === 1 ? 'start-fresh' : undefined;
      if (wake) onWake(wake);
    });
  }, []);

  const openTopic = useCallback((topic: TopicDetail, feedback?: EntryFeedback, earlyPick?: symbol) => {
    if (!focused.current) {
      if (earlyPick) sessionSwitch(holder).cancel(earlyPick);
      return;
    }
    if (topic.state !== 'live') cancelCurrentPick(holder);
    if (topic.state === 'empty') {
      // Add a Session is the phone's Empty Topic page: opening it is the Mac's visit to that page.
      markTopicRead(hostId, topic.id);
      router.push({ pathname: '/topic-add-session', params: { hostId, topicId: topic.id,
        seed: topicSeedParam(topic), ...(fromAttach ? { fromAttach: '1' } : {}) } });
      return;
    }
    const card = { key: topic.id, topic };
    const read = (delivery: Delivery) => readAndAttach(topic.id, delivery);
    if (topic.state === 'dormant') {
      askWake(topic.label, 'This Topic remembers Sessions but has none running.', (wake) => {
        run(card, async (delivery, wakeAgain) => {
          const { end } = await wakeOnce(hostId, (host, sending) =>
            sendCardOrder(host, { kind: 'topic', id: topic.id }, { kind: 'wake', wake }, sending));
          if (!delivery.isCurrent()) return;
          if (end.kind !== 'idle') {
            raiseCardWrite({ fail: (event) => raise.fail({ ...event, row: card.key }) }, WAKE_LABEL[wake], end, { retry: wakeAgain, also: { label: 'Open Topic', onPress: () => run(card, read) } });
            return;
          }
          await read(delivery);
        }, {
          // A wake does not throw, so a failure is one of the read after it: Try again reads, and does not wake a second time.
          retry: read,
        });
      });
      return;
    }
    run(card, (delivery) => topic.sessions.length ? attachTopic(topic, delivery) : read(delivery), { feedback }, earlyPick);
  }, [hostId, router, run, attachTopic, readAndAttach, fromAttach, askWake, raise, holder]);

  const attachSession = useCallback(async (sessionName: string, delivery: Delivery) => {
    const place = await deviceHostStore().placeFor(hostId, { kind: 'session', session: sessionName });
    if (!delivery.isCurrent()) return;
    const attach = await deliverSession({ hostId, destination: { sessionName, topic: null, restore: place }, ...delivery });
    // A Topic held now that lists the Session keeps it, and the Session Place does not apply.
    if (delivery.isCurrent()) onAttached(attach.state().topic === null ? place?.tab ?? null : null);
  }, [hostId, deliverSession, onAttached]);

  const openSession = useCallback((sessionName: string) => {
    run(null, (delivery) => attachSession(sessionName, delivery), { session: sessionName });
  }, [run, attachSession]);

  const wakeSession = useCallback((id: BoardSessionId, wake: Wake) => {
    let woken = '';
    run({ key: cardKey({ kind: 'dormant-session', id }), topic: null }, async (delivery, wakeAgain) => {
      const { end, session } = await wakeOnce(hostId, (host, sending) => wakeBoardSession(host, id, wake, newRequestId(), sending));
      if (!delivery.isCurrent()) return;
      if (session === null) { raiseCardWrite({ fail: (event) => raise.fail({ ...event, row: cardKey({ kind: 'dormant-session', id }) }) }, WAKE_LABEL[wake], end, { retry: wakeAgain }); return; }
      woken = session;
      await attachSession(session, delivery);
    }, {
      // A wake does not throw, so a failure is one of the open after it: Try again opens, and does not wake a second time.
      retry: (delivery) => attachSession(woken, delivery),
    });
  }, [hostId, run, attachSession, raise]);

  const reopenSettled = useCallback((id: TopicId) => {
    const enter = async (delivery: Delivery) => {
      const read = await readTopic(hostId, id);
      if (!delivery.isCurrent()) return;
      if (read.kind === 'failed') throw new Error(read.error);
      if (read.topic.state === 'empty') {
        markTopicRead(hostId, id);
        router.push({ pathname: '/topic-add-session', params: { hostId, topicId: id, seed: topicSeedParam(read.topic) } });
      } else await attachTopic(read.topic, delivery);
    };
    run({ key: id, topic: null }, async (delivery, reopenAgain) => {
      const { end } = await wakeOnce(hostId, (host, sending) =>
        sendCardOrder(host, { kind: 'topic', id }, { kind: 'wake', wake: 'reopen' }, sending));
      if (!delivery.isCurrent()) return;
      if (end.kind !== 'idle') { raiseCardWrite(raise, WAKE_LABEL.reopen, end, { retry: reopenAgain }); return; }
      await enter(delivery);
    }, {
      // A wake does not throw, so a failure is one of the read after it: Try again reads, and does not Reopen a second time.
      retry: enter,
    });
  }, [hostId, run, router, attachTopic, raise]);

  /**
   * Opens a Board Session's card. A live one opens its Session. A Dormant one
   * asks to Reopen or Start Fresh it, and then opens the Session the Host
   * names in its answer.
   */
  const openBoardSession = useCallback((row: BoardSessionRow) => {
    const { card } = row;
    if (card.kind === 'live-session') {
      run({ key: cardKey(card), topic: null }, (delivery) => attachSession(row.name, delivery));
      return;
    }
    cancelCurrentPick(holder);
    askWake(row.name, 'This Board Session has no live Session.', (wake) => {
      wakeSession(card.id, wake);
    });
  }, [wakeSession, run, attachSession, askWake, holder]);

  return {
    openTopic, openSession, openBoardSession, reopenSettled, wakeSession, notices, cancel,
    openingSince: entry?.since ?? null,
    busyCard: entry?.card ?? null, busySession: entry?.session ?? null, busy: entry !== null,
  };
}

/** One wake from a card tap, ended, with the Session the Host names when it names one. */
interface WakeEnd {
  end: HostWrite;
  session: string | null;
}

/**
 * One wake from a card tap, as a Host Write, ended. The tap has its own
 * spinner and its own one-at-a-time rule, so it moves the Host Write itself
 * rather than through a runner.
 */
async function wakeOnce(hostId: string, wake: (host: Host, sending: () => void) => Promise<TopicWrite | BoardSessionWake>): Promise<WakeEnd> {
  const now = () => systemClock.now();
  let write = send(IDLE, now())!;
  try {
    const host = findEnabledHost(await deviceHostStore().load(), hostId);
    if (!host) return { end: ended(write, { kind: 'refused', reason: 'This Host is no longer saved.' }, now()), session: null };
    const result = await wake(host, () => { write = reached(write, 'sending'); });
    switch (result.kind) {
      case 'changed':
        return { end: ended(write, { kind: 'done' }, now()), session: null };
      case 'woke':
        return { end: ended(write, { kind: 'done' }, now()), session: result.session };
      case 'failed':
        return { end: ended(write, { kind: 'refused', reason: result.error }, now()), session: null };
      case 'unknown':
        return { end: ended(write, { kind: 'unknown', reason: result.message }, now()), session: null };
    }
  } catch (error) {
    return { end: ended(write, endOfThrow(error), now()), session: null };
  }
}


/** Reopen the Topic under the current screen without picking a different Session. */
export function useReopenHere(hostId: string | undefined, topic: AttachedTopic | null | undefined) {
  const id = topic?.id;
  const gone = topic?.view.kind === 'failed' && topic.view.error === TOPIC_GONE;
  const [status, setStatus] = useState<'ready' | 'opening' | 'still' | 'failed' | 'opened'>('ready');
  const current = useRef<object | null>(null);
  const [owner, setOwner] = useState({ hostId, id });
  const busy = status === 'opening' || status === 'still';
  if (owner.hostId !== hostId || owner.id !== id) {
    setOwner({ hostId, id });
    setStatus('ready');
  } else if (!gone && !busy && status !== 'ready') {
    setStatus('ready');
  }
  useEffect(() => () => { current.current = null; }, [hostId, id]);
  if (!hostId || !id || (!gone && !busy) || status === 'opened') return null;
  const reopen = async () => {
    if (current.current) return;
    const run = {};
    current.current = run;
    setStatus('opening');
    const slow = systemClock.after(8000, () => {
      if (current.current === run) setStatus('still');
    });
    const minimum = new Promise<void>((resolve) => systemClock.after(1000, resolve));
    const { end } = await wakeOnce(hostId, (host, sending) =>
      sendCardOrder(host, { kind: 'topic', id }, { kind: 'wake', wake: 'reopen' }, sending));
    await minimum;
    systemClock.cancel(slow);
    if (current.current !== run) return;
    current.current = null;
    setStatus(end.kind === 'idle' ? 'opened' : 'failed');
  };
  return {
    text: status === 'still' ? 'Still opening…' : busy ? 'Opening…'
      : status === 'failed' ? 'Not opened · Try again' : 'Settled · Open again',
    tone: busy ? 'busy' as const : status === 'failed' ? 'problem' as const : 'info' as const,
    onPress: busy ? undefined : reopen,
  };
}
