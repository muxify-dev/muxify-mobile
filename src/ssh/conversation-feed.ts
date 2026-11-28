import { conversationCursor, emptyConversation, reduceConversation, type ConversationState } from '@/chat/conversation-store';
import { parseConversationItem } from '@/chat/conversation';
import { describeError } from '@/lib/describe-error';
import type { LifecyclePhase } from '@/tmux/attach';

import { HostServerError, type HostServer, type HostServerCall } from './host-server';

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
}

/**
 * Follows one Agent conversation on a Host Server until the answer is called,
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
 */
export function followConversation(
  server: HostServer,
  options: ConversationFeedOptions,
  onState: (state: ConversationFeedState) => void,
  say: (line: string) => void = () => {},
): () => void {
  let ended = false;
  let paused = false;
  /** Counts the times the app went to the background, so that a ping that a later one overtook subscribes nothing. */
  let backgrounds = 0;
  let call: HostServerCall<unknown> | null = null;
  let conversation = options.resume ?? emptyConversation;
  let reported: ConversationFeedState['kind'] | null = null;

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
    report({ kind: 'failed', error });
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
    say(`following a conversation after ${after ?? 'its start'}`);
    let delivered = false;
    const mine: HostServerCall<unknown> = server.subscribe(
      { conversation: { ...options.target, after, have: conversation.id, watch: options.watch } },
      (json) => {
        if (ended || call !== mine) return;
        try {
          const item = parseConversationItem(json);
          if (item === null) return;
          delivered = true;
          conversation = reduceConversation(conversation, item);
        } catch (error) {
          say(`a conversation item this phone cannot read: ${describeError(error)}`);
          fail(`This phone cannot read the conversation: ${describeError(error)}`);
          return;
        }
        report({ kind: 'following', conversation });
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

  return () => {
    if (ended) return;
    ended = true;
    stopHearing();
    stopLifecycle();
    const mine = call;
    call = null;
    mine?.cancel();
  };
}
