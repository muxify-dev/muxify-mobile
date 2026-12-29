import { useMemo, useState } from 'react';

import { noticesOf, tryAgainAction, type EventClose, type NoticeAction, type ScreenNotice } from '@/domain/screen-notice';
import { systemClock, type Clock } from '@/lib/clock';

/** What an action raises when it ends, as an Event (D9): a failure, or with `done` a thing that the user can take back. */
export interface RaisedEvent {
  row?: string;
  title: string;
  reason?: string;
  done?: boolean;
  /** Runs the action again. The Event closes, and a second failure raises a new one. */
  tryAgain?: () => void;
  /** A way on that is not a retry, such as "Open Topic". It closes the Event too. */
  also?: { label: string; onPress: () => void };
}

/** What a source that ends an action needs from its screen: say how it ended. */
export interface Raise {
  /** An Event: stays until ✕, a swipe up or an action. A newer one of this source replaces it. */
  fail: (event: RaisedEvent) => void;
  /** An Event for a done thing with a way back, such as "Closed 3 Tabs" with Undo. */
  offer: (title: string, back: { label: string; onPress: () => void }) => void;
  /** A Note: a done thing, gone after 4 s. */
  tell: (title: string) => void;
  /**
   * Runs `work`. When it throws, the Event that `failure` makes of the error
   * shows, and its Try again runs `work` again. A `TargetGone` error has no
   * Try again: the thing that `work` acts on is gone.
   */
  attempt: (work: () => Promise<void>, failure: (error: unknown) => Omit<RaisedEvent, 'tryAgain'>) => Promise<void>;
  /** Closes the Event, as ✕ does: the failure it tells of is over. */
  clear: () => void;
}

/** The thing that an action acts on is gone, so Try again cannot help. Its message is the reason the Event gives. */
export class TargetGone extends Error {}

type EventActions = Extract<EventClose, { by: 'x' }>['actions'];

function upTo2(list: readonly NoticeAction[]): EventActions {
  const [first, second] = list;
  return first === undefined ? [] : second === undefined ? [first] : [first, second];
}

/**
 * The source of the Events and Notes that the actions of one screen raise
 * once, when they end: a paste that failed, a copy that went through. For a
 * failure that state already holds, such as a read that failed, see
 * `useFailureEvent`.
 *
 * It holds the last Event and the last Note with the Clock time they were
 * raised, and gives the screen their candidates. ✕, a swipe, an action or the
 * end of a Note clears them here, so the source keeps the only copy of its
 * state (ADR 0060). `key` names the source, so two of them on one screen do
 * not share a key. `raise` stays the same across renders.
 */
export function useRaisedNotices(key: string, clock: Clock = systemClock): { raise: Raise; notices: ScreenNotice[] } {
  const [event, setEvent] = useState<(RaisedEvent & { at: number }) | null>(null);
  const [note, setNote] = useState<{ title: string; at: number } | null>(null);
  const raise = useMemo((): Raise => {
    const fail = (raised: RaisedEvent) => setEvent({ ...raised, at: clock.now() });
    const attempt: Raise['attempt'] = async (work, failure) => {
      try {
        await work();
      } catch (error) {
        fail({ ...failure(error), tryAgain: error instanceof TargetGone ? undefined : () => void attempt(work, failure) });
      }
    };
    return {
      fail,
      offer: (title, back) => fail({ title, done: true, also: back }),
      tell: (title) => setNote({ title, at: clock.now() }),
      attempt,
      clear: () => setEvent(null),
    };
  }, [clock]);
  const notices = useMemo(() => {
    const close = () => setEvent(null);
    const then = (run: () => void) => () => {
      close();
      run();
    };
    return noticesOf(
      event && {
        kind: 'event',
        key: `${key}-event`,
        title: event.title,
        row: event.row,
        reason: event.reason,
        done: event.done,
        at: event.at,
        close: {
          by: 'x',
          onClose: close,
          actions: upTo2([
            ...(event.tryAgain ? [tryAgainAction(then(event.tryAgain))] : []),
            ...(event.also ? [{ id: 'also', label: event.also.label, onPress: then(event.also.onPress) }] : []),
          ]),
        },
      },
      // One key for each Note, so a second Note after the first is a new one to the layer.
      note && {
        kind: 'note',
        key: `${key}-note-${note.at}`,
        title: note.title,
        at: note.at,
        onGone: () => setNote((now) => (now === note ? null : now)),
      },
    );
  }, [key, event, note]);
  return { raise, notices };
}
