import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActionSheetIOS } from 'react-native';

import type { BoardSessionRow } from '@/domain/host-screen';
import { ended, IDLE, reached, send, type HostWrite } from '@/domain/host-write';
import { systemClock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { deviceHostStore } from '@/storage/device-store';
import type { Host, PlaceTab } from '@/storage/records';
import { useAttachHolder, useOpenSession } from '@/tmux/attach-context';
import { captureAttachOrigin, type AttachOrigin } from '@/tmux/attach-holder';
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
  const [entry, setEntry] = useState<{ card: string | null; session: string | null } | null>(null);
  const running = useRef<symbol | null>(null);
  // The failure of an entry: an Event on the screen that holds this hook, from `notices`.
  const raised = useRaisedNotices('host-entry');
  const focused = useRef(false);
  const focusRevision = useRef(0);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => {
      focused.current = false;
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
    const result = await readTopic(hostId, id);
    if (!delivery.isCurrent()) return;
    if (result.kind === 'failed') throw new Error(result.error);
    await attachTopic(result.topic, delivery);
  }, [hostId, attachTopic]);

  /**
   * `card` is the card that shows the spinner, by its `cardKey`, and the Topic
   * it is, which the failure Event names. Null for a plain Session. `retry` is
   * its Try again.
   *
   * A Topic tapped on a list that was old may be gone from the Host by now. A
   * failure then says so, when the newest snapshot no longer has the Topic.
   */
  const run = useCallback((card: { key: string; topic: TopicDetail | null } | null, work: (delivery: Delivery) => Promise<void>, retry?: () => void, feedback?: EntryFeedback, session: string | null = null) => {
    if (running.current || !focused.current) return;
    const operation = Symbol();
    const revision = focusRevision.current;
    running.current = operation;
    const isCurrent = () => focused.current && focusRevision.current === revision && running.current === operation && (feedback?.isCurrent() ?? true);
    const delivery = { origin: captureAttachOrigin(holder.current()), isCurrent };
    setEntry({ card: card?.key ?? null, session });
    void work(delivery).catch((error) => {
      if (!isCurrent()) return;
      if (feedback) { feedback.onError(error); return; }
      const newest = appConnections().listing(hostId)?.received?.snapshot;
      if (card?.topic && newest && !hasTopic(newest, card.topic.id)) {
        raised.fail({ title: 'Could not open Topic', reason: `${card.topic.label} was closed on the Mac.` });
        return;
      }
      raised.fail({ title: card?.topic ? 'Could not open Topic' : 'Could not open Session', reason: describeError(error), tryAgain: retry });
    }).finally(() => {
      if (running.current !== operation) return;
      running.current = null;
      setEntry(null);
    });
  }, [holder, hostId, raised]);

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

  const openTopic = useCallback((topic: TopicDetail, feedback?: EntryFeedback) => {
    if (running.current || !focused.current) return;
    if (topic.state === 'empty') {
      // Add a Session is the phone's Empty Topic page: opening it is the Mac's visit to that page.
      markTopicRead(hostId, topic.id);
      router.push({ pathname: '/topic-add-session', params: { hostId, topicId: topic.id,
        seed: topicSeedParam(topic), ...(fromAttach ? { fromAttach: '1' } : {}) } });
      return;
    }
    const card = { key: topic.id, topic };
    const retryRead = () => run(card, (delivery) => readAndAttach(topic.id, delivery), retryRead);
    if (topic.state === 'dormant') {
      askWake(topic.label, 'This Topic remembers Sessions but has none running.', (wake) => {
        const wakeAgain = () => run(card, wakeIt, retryRead);
        const wakeIt = async (delivery: Delivery) => {
          const { end } = await wakeOnce(hostId, (host, sending) =>
            sendCardOrder(host, { kind: 'topic', id: topic.id }, { kind: 'wake', wake }, sending));
          if (!delivery.isCurrent()) return;
          if (end.kind !== 'idle') {
            raiseCardWrite(raised, WAKE_LABEL[wake], end, { retry: wakeAgain, look: { label: 'Open Topic', onPress: retryRead } });
            return;
          }
          await readAndAttach(topic.id, delivery);
        };
        run(card, wakeIt, retryRead);
      });
      return;
    }
    const open = () => run(card, (delivery) => topic.sessions.length ? attachTopic(topic, delivery) : readAndAttach(topic.id, delivery), open, feedback);
    open();
  }, [hostId, router, run, attachTopic, readAndAttach, fromAttach, askWake, raised]);

  const attachSession = useCallback(async (sessionName: string, delivery: Delivery) => {
    const place = await deviceHostStore().placeFor(hostId, { kind: 'session', session: sessionName });
    if (!delivery.isCurrent()) return;
    const attach = await deliverSession({ hostId, destination: { sessionName, topic: null, restore: place }, ...delivery });
    // A Topic held now that lists the Session keeps it, and the Session Place does not apply.
    if (delivery.isCurrent()) onAttached(attach.state().topic === null ? place?.tab ?? null : null);
  }, [hostId, deliverSession, onAttached]);

  const openSession = useCallback((sessionName: string) => {
    const open = () => run(null, (delivery) => attachSession(sessionName, delivery), open, undefined, sessionName);
    open();
  }, [run, attachSession]);

  const wakeSession = useCallback((id: BoardSessionId, wake: Wake) => {
    const wakeAgain = () => run({ key: cardKey({ kind: 'dormant-session', id }), topic: null }, async (delivery) => {
      const { end, session } = await wakeOnce(hostId, (host, sending) => wakeBoardSession(host, id, wake, newRequestId(), sending));
      if (!delivery.isCurrent()) return;
      if (session === null) { raiseCardWrite(raised, WAKE_LABEL[wake], end, { retry: wakeAgain }); return; }
      await attachSession(session, delivery);
    });
    wakeAgain();
  }, [hostId, run, attachSession, raised]);

  const reopenSettled = useCallback((id: TopicId) => {
    const reopenAgain = () => run({ key: id, topic: null }, async (delivery) => {
      const { end } = await wakeOnce(hostId, (host, sending) =>
        sendCardOrder(host, { kind: 'topic', id }, { kind: 'wake', wake: 'reopen' }, sending));
      if (!delivery.isCurrent()) return;
      if (end.kind !== 'idle') { raiseCardWrite(raised, WAKE_LABEL.reopen, end, { retry: reopenAgain }); return; }
      const read = await readTopic(hostId, id);
      if (!delivery.isCurrent()) return;
      if (read.kind === 'failed') throw new Error(read.error);
      if (read.topic.state === 'empty') {
        markTopicRead(hostId, id);
        router.push({ pathname: '/topic-add-session', params: { hostId, topicId: id, seed: topicSeedParam(read.topic) } });
      } else await attachTopic(read.topic, delivery);
    });
    reopenAgain();
  }, [hostId, run, router, attachTopic, raised]);

  /**
   * Opens a Board Session's card. A live one opens its Session. A Dormant one
   * asks to Reopen or Start Fresh it, and then opens the Session the Host
   * names in its answer.
   */
  const openBoardSession = useCallback((row: BoardSessionRow) => {
    const { card } = row;
    if (card.kind === 'live-session') {
      const open = () => run({ key: cardKey(card), topic: null }, (delivery) => attachSession(row.name, delivery), open);
      open();
      return;
    }
    askWake(row.name, 'This Board Session has no live Session.', (wake) => {
      wakeSession(card.id, wake);
    });
  }, [wakeSession, run, attachSession, askWake]);

  return {
    openTopic, openSession, openBoardSession, reopenSettled, wakeSession, notices: raised.notices,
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
    const host = (await deviceHostStore().load()).hosts.find((candidate) => candidate.id === hostId);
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
