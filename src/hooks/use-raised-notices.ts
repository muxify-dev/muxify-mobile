import { useCallback, useMemo, useState } from 'react';

import { noticesOf, tryAgainAction, type EventClose, type NoticeAction, type ScreenNotice } from '@/domain/screen-notice';
import { systemClock, type Clock } from '@/lib/clock';

/** A failure that an action raises when it ends, as an Event (D9). */
export interface RaisedEvent {
  title: string;
  reason?: string;
  /** Runs the action again. The Event closes, and a second failure raises a new one. */
  tryAgain?: () => void;
  /** A way on that is not a retry, such as "Open Topic". It closes the Event too. */
  also?: { label: string; onPress: () => void };
}

/** What a source that ends an action needs from its screen: say how it ended. */
export interface Raise {
  /** An Event: stays until ✕, a swipe up or an action. A newer one of this source replaces it. */
  fail: (event: RaisedEvent) => void;
  /** A Note: a done thing, gone after 4 s. */
  tell: (title: string) => void;
}

type EventActions = Extract<EventClose, { by: 'x' }>['actions'];

function upTo2(list: readonly NoticeAction[]): EventActions {
  const [first, second] = list;
  return first === undefined ? [] : second === undefined ? [first] : [first, second];
}

/**
 * Pushed: for what an action says once when it ends. For a failure that state already holds, see `useFailureEvent`.
 *
 * The source of the Events and Notes that the actions of one screen raise
 * when they end: a paste that failed, a copy that went through. It holds the
 * last Event and the last Note with the Clock time they were raised, and gives
 * the screen their candidates. ✕, a swipe, an action or the end of a Note
 * clears them here, so the source keeps the only copy of its state (ADR 0060).
 * `key` names the source, so two of them on one screen do not share a key.
 */
export function useRaisedNotices(key: string, clock: Clock = systemClock): Raise & { notices: ScreenNotice[] } {
  const [event, setEvent] = useState<(RaisedEvent & { at: number }) | null>(null);
  const [note, setNote] = useState<{ title: string; at: number } | null>(null);
  const fail = useCallback((raised: RaisedEvent) => setEvent({ ...raised, at: clock.now() }), [clock]);
  const tell = useCallback((title: string) => setNote({ title, at: clock.now() }), [clock]);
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
        reason: event.reason,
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
  return useMemo(() => ({ notices, fail, tell }), [notices, fail, tell]);
}
