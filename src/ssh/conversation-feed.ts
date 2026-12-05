import {
  conversationCursor, emptyConversation, isCutMessage, reduceConversation, resumedAt, withOlderEntries, withWholeEntry, type ConversationState,
} from '@/chat/conversation-store';
import { parseConversationEntries, parseConversationItem, type ConversationEntries, type Entry } from '@/chat/conversation';
import { systemClock, type Clock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import type { LifecyclePhase } from '@/tmux/attach';

import { HostServerError, type HostServer, type HostServerCall } from './host-server';

/** The most whole reads of cut messages that a follow runs at once. */
const WHOLE_READS = 4;

/** Whose conversation: a Pane's Agent, or a sub-agent's, named by its parent's conversation id. */
export type ConversationTarget =
  | { pane: string }
  | { thread: { id: string; kind: string; parent: string } };

export type ConversationFeedState =
  /** The Host Server has no `conversation`, or none runs. A client shows the Terminal View only. */
  | { kind: 'no-feed' }
  | { kind: 'following'; conversation: ConversationState }
  | { kind: 'failed'; error: string };

export interface ConversationFeedOptions {
  target: ConversationTarget;
  /** True only while a Chat View shows the Pane: it holds a waiting hook. */
  watch: boolean;
  /** The app's foreground and background, as `HostConnections.subscribeLifecycle` gives them. */
  lifecycle: (listener: (phase: LifecyclePhase) => void) => () => void;
  /**
   * What the phone held when it followed this conversation last. The first
   * subscription asks only for what comes after it.
   */
  resume?: ConversationState;
  clock?: Clock;
}

/** A follow that runs. */
export interface ConversationFollow {
  /** Ends the subscription. No state is reported after it. */
  stop(): void;
  /**
   * Puts older Entries, which a `conversation_entries` read got for the
   * conversation `id`, in front of the held ones, and reports the state. A page
   * for a conversation that a `head` reset replaced changes nothing.
   */
  addOlder(id: string, page: ConversationEntries): void;
}

/**
 * Follows one Agent conversation on a Host Server until it is stopped,
 * and tells `onState` what the phone holds of it after each item. The store
 * is the reducer of the items, and its cursor is the `after` of every
 * subscription, with `have` the id it holds, so that a new subscription sends
 * only what the store lacks.
 *
 * It subscribes again with that cursor when the server starts again on the
 * same Connection, and when the Host ends a subscription that had sent items
 * while the server stays live. It ends its subscription when the app goes to
 * the background and, on the return, subscribes again once a `ping` has shown
 * the Connection lives (ADR 0031). Without `conversation` in the server's
 * `hello` it sends nothing and reports "no feed". An item it cannot read ends
 * the feed with `failed`: skipping it would leave a gap behind the cursor.
 *
 * A user or Agent message that the Host cut comes whole: the follow reads
 * it with `conversation_entries` `whole`, newest first, a few at a time, and
 * reports the state with the whole text in its place. A read that fails
 * leaves the cut text, with "Show all", until the next subscription.
 */
export function followConversation(
  server: HostServer,
  options: ConversationFeedOptions,
  onState: (state: ConversationFeedState) => void,
  say: (line: string) => void = () => {},
): ConversationFollow {
  let ended = false;
  let paused = false;
  /** Counts the times the app went to the background, so that a ping that a later one overtook subscribes nothing. */
  let backgrounds = 0;
  let call: HostServerCall<unknown> | null = null;
  let conversation = options.resume ?? emptyConversation;
  let reported: ConversationFeedState['kind'] | null = null;
  /** The whole reads that run, by the cut Entry each one reads. */
  const reading = new Map<Entry, HostServerCall<unknown>>();
  /** The cut Entries whose whole read failed in this subscription: they keep "Show all". */
  let unread = new WeakSet<Entry>();

  function report(state: ConversationFeedState): void {
    reported = state.kind;
    onState(state);
  }

  function fail(error: string): void {
    ended = true;
    stopHearing();
    stopLifecycle();
    call?.cancel();
    call = null;
    stopReading();
    report({ kind: 'failed', error });
  }

  /** Reads the newest cut messages held whole, while fewer than `WHOLE_READS` reads run. */
  function readWholeMessages(): void {
    const id = conversation.id;
    if (ended || paused || id === null) return;
    for (let i = conversation.entries.length - 1; i >= 0 && reading.size < WHOLE_READS; i--) {
      const cut = conversation.entries[i]!;
      if (!isCutMessage(cut) || reading.has(cut) || unread.has(cut)) continue;
      const mine = server.request({ conversation_entries: { conversation: id, index: cut.index, whole: true } });
      reading.set(cut, mine);
      const done = (whole: Entry | undefined, why: string | null) => {
        if (reading.get(cut) !== mine) return;
        reading.delete(cut);
        const next = whole === undefined ? conversation : withWholeEntry(conversation, id, cut, whole);
        if (next === conversation) {
          // Not read again in this subscription. A new copy of the Entry is another object, and is read.
          unread.add(cut);
          if (whole === undefined) say(`no whole text of Entry ${cut.index}: ${why ?? 'the Host sent another Entry'}`);
        } else {
          conversation = next;
          report({ kind: 'following', conversation });
        }
        readWholeMessages();
      };
      mine.then(
        (json) => {
          try {
            done(parseConversationEntries(json).entries.find((entry) => entry.index === cut.index), null);
          } catch (error) {
            done(undefined, describeError(error));
          }
        },
        (error: unknown) => done(undefined, describeError(error)),
      );
    }
  }

  function stopReading(): void {
    const calls = [...reading.values()];
    reading.clear();
    for (const each of calls) each.cancel();
  }

  /** Subscribes when the server is live with `conversation`; reports "no feed" when it never will be. */
  function follow(): void {
    if (ended || paused || call !== null) return;
    const state = server.state();
    if (state.kind === 'sessions-only' || state.kind === 'closed' || (state.kind === 'live' && !state.conversation)) {
      if (reported === 'no-feed') return;
      say(`no conversation feed: ${state.kind === 'live' ? 'the Host Server has no conversation' : state.kind}`);
      report({ kind: 'no-feed' });
      return;
    }
    if (state.kind === 'live') subscribe();
  }

  function subscribe(): void {
    const after = conversationCursor(conversation);
    say(`following a conversation after ${after ?? 'its start'}${options.watch ? ', watching' : ''}`);
    let delivered = false;
    let headSeen = false;
    unread = new WeakSet();
    const mine: HostServerCall<unknown> = server.subscribe(
      { conversation: { ...options.target, after, have: conversation.id, watch: options.watch } },
      (json) => {
        if (ended || call !== mine) return;
        const receivedAt = (options.clock ?? systemClock).now();
        try {
          const item = parseConversationItem(json);
          if (item === null) return;
          delivered = true;
          if (item.kind === 'head' && !headSeen) {
            headSeen = true;
            const resumed = resumedAt(conversation, after, item.head);
            if (resumed !== conversation) say(`the Transcript grew more than a page past ${after}, so the held Entries go`);
            conversation = resumed;
          }
          conversation = reduceConversation(conversation, item);
          if (item.kind === 'head') {
            const clockOffset = item.head.now === null ? 0 : item.head.now - receivedAt;
            conversation = { ...conversation, clockOffset };
          }
        } catch (error) {
          say(`a conversation item this phone cannot read: ${describeError(error)}`);
          fail(`This phone cannot read the conversation: ${describeError(error)}`);
          return;
        }
        report({ kind: 'following', conversation });
        readWholeMessages();
      },
    );
    call = mine;
    mine.then(
      () => {
        if (call !== mine) return;
        call = null;
        // The Host ended it with the server live: ask again, unless it ended with nothing to say.
        if (delivered) follow();
      },
      (error: unknown) => {
        if (ended || call !== mine) return;
        call = null;
        if (server.state().kind === 'closed') return;
        const stopped = error instanceof HostServerError && error.code === 'unavailable';
        // The server stopped: the next live server on this Connection is asked again.
        if (stopped) follow();
        else fail(error instanceof HostServerError ? error.message : describeError(error));
      },
    );
  }

  const stopHearing = server.onState(() => follow());

  const stopLifecycle = options.lifecycle((phase) => {
    if (ended) return;
    if (phase === 'background') {
      backgrounds += 1;
      paused = true;
      const mine = call;
      call = null;
      mine?.cancel();
      stopReading();
      return;
    }
    if (phase !== 'active' || !paused) return;
    const seen = backgrounds;
    server.request({ ping: {} }).then(
      () => {
        if (ended || seen !== backgrounds) return;
        paused = false;
        follow();
      },
      () => {
        // The Connection is not alive: its close ends the server, and a new Connection's feed starts afresh.
        say('no answer to the ping after the return, so the conversation is not followed again');
      },
    );
  });

  follow();

  return {
    stop: () => {
      if (ended) return;
      ended = true;
      stopHearing();
      stopLifecycle();
      const mine = call;
      call = null;
      mine?.cancel();
      stopReading();
    },
    addOlder: (id, page) => {
      if (ended) return;
      const next = withOlderEntries(conversation, id, page);
      if (next === conversation) return;
      say(`${next.entries.length - conversation.entries.length} older Entries from ${next.entries[0]!.index}`);
      conversation = next;
      report({ kind: 'following', conversation });
      readWholeMessages();
    },
  };
}
