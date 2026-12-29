import { useMemo } from 'react';
import { Alert } from 'react-native';

import type { HostWrite } from '@/domain/host-write';
import { closeTopic, orderLabel, sendCardOrder, type CardOrder } from '@/topics/act-on-card';
import { cardKey, type BoardCard } from '@/topics/board-card';
import type { TopicId } from '@/topics/environment';
import type { ClosingAction } from '@/topics/host-writes';
import { closeAlert, TOPIC_ACTION_LABEL } from '@/topics/topic-action';
import type { TopicWrite } from '@/topics/topic-edit';

import { useHostWrites, type HostWriteRun } from './use-host-write';
import { useRaisedNotices, type Raise, type RaisedEvent } from './use-raised-notices';

/** The sends a card's writes go through. A test passes its own. */
export interface CardSends {
  order: typeof sendCardOrder;
  close: typeof closeTopic;
}

const HOST_SENDS: CardSends = { order: sendCardOrder, close: closeTopic };

/**
 * The writes a card sends on the Host Screen: a menu order, a drop, a wake,
 * and a Topic's Settle and Forget. The card shows a spinner while its write
 * runs, and a second order for it is ignored. The menu has closed by then, so
 * the end comes as an Event on the screen: `notices`. Nothing is read after
 * the write: the Host Server pushes the Listing that shows where the Mac put
 * the card, which is also the check of an unsure write. `onDone` runs when a
 * write ended done.
 */
export function useCardWrites(hostId: string, sends: CardSends = HOST_SENDS, onDone?: () => void) {
  const writes = useHostWrites(hostId, undefined, onDone);
  const { raise, notices } = useRaisedNotices('card-write');
  return useMemo(() => {
    const report = (card: BoardCard, label: string, send: (run: HostWriteRun, retry: boolean) => Promise<TopicWrite>, done?: () => void) =>
      reportWrite(raise, cardKey(card), label, (again) => writes.sendAndReport(cardKey(card), async (run) => {
        const write = await send(run, again);
        if (write.kind === 'failed') run.refuse(write.error);
        if (write.kind === 'unknown') run.unsure(write.message);
      }, { placeholder: { kind: 'row', row: cardKey(card), doing: label } }), done);
    const order = (card: BoardCard, order: CardOrder) =>
      report(card, orderLabel(order), ({ host, step }, retry) => sends.order(host, card, order, () => step('sending'), retry));
    /** `done` runs once the Host has closed the Topic, also after a Try again. */
    const close = (topic: TopicId, action: ClosingAction, done?: () => void) =>
      report({ kind: 'topic', id: topic }, TOPIC_ACTION_LABEL[action], ({ host, step }) =>
        sends.close(host, topic, action, () => step('sending')), done);
    /**
     * Settle… and Forget…: the confirm alert first, which offers to keep the
     * Topic's Sessions running or to stop them, and the close only on a pick.
     */
    const askClose = (kind: 'settle' | 'forget', topic: { id: TopicId; label: string }, done?: () => void) => {
      const alert = closeAlert(kind, topic.label);
      Alert.alert(alert.title, alert.message, [
        { text: TOPIC_ACTION_LABEL[alert.keep], onPress: () => void close(topic.id, alert.keep, done) },
        { text: TOPIC_ACTION_LABEL[alert.stop], style: 'destructive', onPress: () => void close(topic.id, alert.stop, done) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    };
    return { order, close, askClose, writing: (key: string) => writes.state(key).kind === 'running', notices };
  }, [writes, sends, raise, notices]);
}

/**
 * Sends a write that reports its end once, and raises how it ended. `write`
 * resolves to undefined when a write of the same target already runs. A tap
 * then does nothing, but Try again says so, since the user waits for an answer.
 * `done` runs when the write, or its Try again, went through.
 */
export function reportWrite(raise: Pick<Raise, 'fail'>, row: string, label: string, write: (again: boolean) => Promise<HostWrite | undefined>, done?: () => void): Promise<void> {
  const target = { fail: (event: RaisedEvent) => raise.fail({ ...event, row }) };
  const send = async (again: boolean): Promise<void> => {
    const end = await write(again);
    const retry = () => void send(true);
    if (end?.kind === 'idle') done?.();
    if (end !== undefined) raiseCardWrite(target, label, end, { retry });
    else if (again) target.fail({ title: `Could not ${label}`, reason: 'Another write to it is still running.', tryAgain: retry });
  };
  return send(false);
}

/**
 * Says how a card's write ended: an Event for a failed or unsure end, nothing
 * when it went through. `retry` is Try again for a failed end. `also` is a
 * way on for an unsure end, for a caller that does not read the Listing again
 * by itself.
 */
export function raiseCardWrite(
  raise: Pick<Raise, 'fail'>,
  label: string,
  end: HostWrite,
  { retry, also }: Pick<RaisedEvent, 'also'> & { retry?: () => void } = {},
) {
  if (end.kind === 'failed') raise.fail({ title: `Could not ${label}`, reason: end.reason, tryAgain: retry });
  if (end.kind === 'unsure') {
    raise.fail({
      title: `${label} may have happened`,
      reason: `${end.reason} It may still be working: look again in a moment.`,
      also,
    });
  }
}
