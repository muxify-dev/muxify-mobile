import type { ConversationState } from '@/chat/conversation-store';
import { stillPending } from '@/chat/pending';
import { systemClock } from '@/lib/clock';
import { whyDiscarded } from '@/lib/input-notice-copy';
import { shellQuote } from '@/tmux/commands';
import type { MessageFate, MessageId } from '@/outbox/key-lane';
import { newRequestId } from '@/topics/request';

import {
  bubbleOf, EMPTY_DRAFT, handBack, held, inputOf, merged, resend, send as handOff, took, typed,
  type Attachment, type Bubble, type DraftMessage, type Lane, type Route,
} from './handoff';
import { abortable, checkAborted, uniqueId, type AttachmentFile, type ComposerDestination, type SayEnd, type UploadProgress } from './types';

export type { Attachment } from './handoff';

/**
 * Only an upload keeps the Draft from taking edits. A message that has left
 * the input is a Message of the Handoff (`handoff.ts`), not a phase of the Draft.
 */
export type DraftPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'uploading'; readonly progress?: UploadProgress };

export interface Draft {
  text: string;
  attachments: Attachment[];
  phase: DraftPhase;
  message?: string;
}

export interface Composer {
  draft(paneId: string): Draft;
  subscribe(listener: () => void): () => void;
  edit(paneId: string, text: string): void;
  add(paneId: string, name: string, prepare: () => Promise<AttachmentFile>, release?: () => void): void;
  remove(paneId: string, id: string): void;
  retry(paneId: string, id: string): void;
  /**
   * Sends the Draft: the input empties at once, and its text and Attachments
   * are a Message of the Handoff, a bubble, until the Agent's Transcript has
   * it (D4). A send that fails before the Host hands them back to the input.
   * When the conversation's Chat Adapter takes `say`, the message goes into
   * the say Lane as a Say, with a Request id, and the background does not
   * cancel it. Else it is a paste into the Pane's key Lane.
   */
  send(paneId: string, conversation?: ChatConversation | null): Promise<void>;
  /** What became of the message that a Send handed to the Pane's key Lane. */
  settle(paneId: string, id: MessageId, fate: MessageFate): void;
  /** The Pane's bubbles, oldest first: messages sent and not in the Transcript yet, and Says the Lane could not settle. */
  pending(paneId: string): readonly Bubble[];
  /**
   * The user's choice for a Say that the Lane could not settle. `send` sends it
   * again with the same Request id, `edit` moves its text to the input after
   * what was typed since, `discard` drops it.
   */
  heldSay(paneId: string, id: MessageId, action: 'send' | 'edit' | 'discard'): void;
  /** Drops the Pane's bubbles that `conversation` answered or no longer has (see `stillPending`). */
  reconcile(paneId: string, conversation: Pick<ConversationState, 'id' | 'agent' | 'entries'>): void;
  /** Empties a Draft that takes edits. */
  clear(paneId: string): void;
  /**
   * Moves a Draft's text and attachments into another Pane's Draft, after
   * the text that Draft has, and drops the first Draft. False when either
   * Draft takes no edit, or there is nothing to move.
   */
  move(from: string, to: string): boolean;
  cancel(paneId: string): void;
  interrupt(): void;
  /**
   * The Attach that carried the Composer's messages has closed. Uploads stop
   * and hand their message back to the Draft. A paste that the closed key Lane
   * had not settled goes, because nothing can say any more what became of it.
   * Drafts stay, and so do Says: the Host's say Lane still settles those.
   */
  detach(): void;
}

/** What a Send reads of the conversation that the Chat View shows. */
export type ChatConversation = Pick<ConversationState, 'id' | 'agent' | 'count' | 'verbs'>;

const IDLE = { kind: 'idle' } as const;
const EMPTY: Draft = { text: '', attachments: [], phase: IDLE };
const NO_BUBBLES: readonly Bubble[] = [];
/** The Draft takes no edit: its attachments upload. */
export const busy = (draft: Draft) => draft.phase.kind !== 'idle';


/** One Draft per Pane, surviving screens, Connection replacements and the Attach itself (see `composers.ts`). */
export function createComposer(destination: (paneId: string) => ComposerDestination, now: () => number = () => systemClock.now()): Composer {
  const drafts = new Map<string, Draft>();
  const bubbles = new Map<string, readonly Bubble[]>();
  const preparations = new Map<string, () => Promise<AttachmentFile>>();
  const releases = new Map<string, () => void>();
  const attempts = new Map<string, object>();
  const sends = new Map<string, { readonly id: MessageId; readonly controller: AbortController }>();
  const listeners = new Set<() => void>();

  const draft = (paneId: string) => drafts.get(paneId) ?? EMPTY;
  function notify() { for (const listener of [...listeners]) listener(); }
  /** Changes what the Draft holds except its text: the text is the Handoff's, and goes in through `setInput` alone (R8). */
  function change(paneId: string, over: Partial<Omit<Draft, 'text'>>) {
    drafts.set(paneId, { ...draft(paneId), ...over });
    notify();
  }
  /** The one write of the input's text. The `input` is a Draft message that `handoff.ts` made, so no other place chooses the text. */
  function setInput(paneId: string, input: DraftMessage, over: Partial<Omit<Draft, 'text' | 'attachments'>> = {}) {
    drafts.set(paneId, { ...draft(paneId), ...over, text: input.text, attachments: [...input.attachments] });
    notify();
  }
  const pending = (paneId: string) => bubbles.get(paneId) ?? NO_BUBBLES;
  function setBubbles(paneId: string, next: readonly Bubble[]) {
    if (next === pending(paneId)) return;
    if (next.length === 0) bubbles.delete(paneId);
    else bubbles.set(paneId, next);
    notify();
  }
  /** Replaces the bubble `id` with `next`, or drops it for null. */
  function replace(paneId: string, id: MessageId, next: Bubble | null) {
    setBubbles(paneId, pending(paneId).flatMap((one) => (one.id !== id ? [one] : next === null ? [] : [next])));
  }
  const bubble = (paneId: string, id: MessageId) => pending(paneId).find((one) => one.id === id);
  /** A bubble that the Host has not taken: its text can still go back to the input. */
  const unsettled = (one: Bubble | undefined): one is Bubble => one !== undefined && (one.at === 'held' || one.took === null);

  function cleanup(file?: AttachmentFile) { try { file?.dispose(); } catch { /* Best effort cache cleanup. */ } }
  /** The files of Attachments that no Draft or bubble needs any more. */
  function dispose(items: readonly Attachment[]) {
    for (const item of items) {
      cleanup(item.file);
      release(item.id);
      attempts.delete(item.id);
    }
  }
  function empty(paneId: string) {
    dispose(draft(paneId).attachments);
    setInput(paneId, EMPTY_DRAFT, { phase: IDLE, message: undefined });
  }
  function release(id: string) {
    releases.get(id)?.();
    releases.delete(id);
    preparations.delete(id);
  }
  async function prepare(paneId: string, id: string) {
    const source = preparations.get(id);
    if (!source) return;
    const attempt = {};
    attempts.set(id, attempt);
    const update = (over: Partial<Attachment>) => change(paneId, {
      attachments: draft(paneId).attachments.map((item) => item.id === id ? { ...item, ...over } : item),
    });
    update({ phase: 'preparing' });
    try {
      const file = await source();
      if (attempts.get(id) !== attempt) { cleanup(file); return; }
      update({ name: file.name, file, phase: 'ready' });
    } catch {
      if (attempts.get(id) === attempt) update({ phase: 'failed' });
    }
  }

  /**
   * The message goes back to the input, after what the user typed since, with
   * `message` as the reason (the Handoff's `handBack`). A bubble that the Host
   * took has nothing to hand back.
   */
  function backToInput(paneId: string, id: MessageId, message: string) {
    const one = bubble(paneId, id);
    if (!unsettled(one)) return;
    replace(paneId, id, null);
    setInput(paneId, handBack(one, inputOf(draft(paneId))), { phase: IDLE, message });
  }

  /** What the say Lane says of a Say, as the Handoff's moves. Each end can come after another: a late answer after in doubt. */
  function sayEnded(paneId: string, id: MessageId, end: SayEnd) {
    const one = bubble(paneId, id);
    if (one === undefined || (one.at === 'pending' && one.took !== null)) return;
    if (end.kind === 'took') {
      dispose(one.attachments);
      replace(paneId, id, took(one, end.index));
    } else if (end.kind === 'refused') {
      backToInput(paneId, id, `Not sent: ${end.reason}. The Draft is kept.`);
    } else if (one.at === 'pending') {
      replace(paneId, id, held(one, ['in-doubt']));
    }
  }

  const composer: Composer = {
    draft,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    edit(paneId, text) {
      if (!busy(draft(paneId))) setInput(paneId, typed(inputOf(draft(paneId)), text));
    },
    add(paneId, name, source, releaseSource) {
      if (busy(draft(paneId))) { releaseSource?.(); return; }
      const id = uniqueId();
      preparations.set(id, source);
      if (releaseSource) releases.set(id, releaseSource);
      change(paneId, { attachments: [...draft(paneId).attachments, { id, name, phase: 'preparing' }], message: undefined });
      void prepare(paneId, id);
    },
    remove(paneId, id) {
      if (busy(draft(paneId))) return;
      cleanup(draft(paneId).attachments.find((item) => item.id === id)?.file);
      attempts.delete(id);
      release(id);
      change(paneId, { attachments: draft(paneId).attachments.filter((item) => item.id !== id) });
    },
    retry(paneId, id) {
      if (!busy(draft(paneId)) && draft(paneId).attachments.some((item) => item.id === id && item.phase === 'failed')) {
        void prepare(paneId, id);
      }
    },
    async send(paneId, conversation) {
      const snapshot = draft(paneId);
      if (busy(snapshot) || (!snapshot.text.trim() && !snapshot.attachments.length)) return;
      if (snapshot.attachments.some((item) => item.phase !== 'ready')) return;
      const id = uniqueId() as MessageId;
      const sayTo = conversation?.verbs.includes('say') ? conversation.id : null;
      const lane: Lane = sayTo !== null ? { kind: 'say', request: newRequestId() } : { kind: 'paste' };
      const route: Route | null = conversation && conversation.agent !== null ? { conversation: conversation.id, from: conversation.count } : null;
      const uploads = snapshot.attachments.length > 0;
      const controller = new AbortController();
      sends.set(paneId, { id, controller });
      // The input empties at Send (D4): the text and the Attachments are the bubble's from here.
      setBubbles(paneId, [...pending(paneId), handOff(inputOf(snapshot), id, lane, route, now())]);
      setInput(paneId, EMPTY_DRAFT, { phase: uploads ? { kind: 'uploading' } : IDLE, message: undefined });
      try {
        const target = destination(paneId);
        const paths: string[] = [];
        const total = snapshot.attachments.reduce((sum, item) => sum + item.file!.size, 0);
        let completed = 0;
        for (const item of snapshot.attachments) {
          const file = item.file!;
          checkAborted(controller.signal);
          paths.push(await abortable(target.upload(file, controller.signal, ({ sent }) => {
            if (!controller.signal.aborted) change(paneId, { phase: { kind: 'uploading', progress: { sent: completed + sent, total } } });
          }), controller.signal));
          completed += file.size;
        }
        checkAborted(controller.signal);
        const message = [snapshot.text, paths.map(shellQuote).join(' ')].filter(Boolean).join('\n');
        // Before the Lane is asked: a Lane that holds the message can settle it inside the call.
        change(paneId, { phase: IDLE });
        if (sayTo !== null && lane.kind === 'say') target.say({ conversation: sayTo, text: message }, lane.request, (end) => sayEnded(paneId, id, end));
        else target.deliver(message, id);
      } catch (error) {
        const said = error instanceof Error ? error.message : 'Couldn’t send. Draft kept.';
        backToInput(paneId, id, said);
        change(paneId, { phase: IDLE });
      } finally {
        if (sends.get(paneId)?.id === id) sends.delete(paneId);
      }
    },
    settle(paneId, id, fate) {
      const one = bubble(paneId, id);
      if (one === undefined || one.at !== 'pending' || one.lane.kind !== 'paste' || one.took !== null) return;
      if (fate.kind === 'discarded') {
        backToInput(paneId, id, `Not sent: ${whyDiscarded(fate.reason)}. The Draft is kept.`);
        return;
      }
      dispose(one.attachments);
      // `taken`: the keys went back to the user, who edits their text now. `delivered`: the Agent has it, and its Entry comes.
      replace(paneId, id, fate.kind === 'delivered' && one.route !== null ? took(one, null) : null);
    },
    pending,
    heldSay(paneId, id, action) {
      const one = bubble(paneId, id);
      if (one === undefined || one.at !== 'held') return;
      if (action === 'send') {
        const again = resend(one, now());
        const target = destination(paneId);
        replace(paneId, id, again);
        try {
          target.say({ conversation: one.route?.conversation ?? '', text: one.text }, one.request, (end) => sayEnded(paneId, id, end));
        } catch (error) {
          replace(paneId, id, one);
          change(paneId, { message: error instanceof Error ? error.message : 'Couldn’t send.' });
        }
      } else if (action === 'edit') {
        if (!busy(draft(paneId))) backToInput(paneId, id, '');
      } else {
        dispose(one.attachments);
        replace(paneId, id, null);
      }
    },
    reconcile(paneId, conversation) {
      const mine = pending(paneId);
      const shown = mine.flatMap((one) => bubbleOf(one) ?? []);
      const rest = stillPending(shown, conversation);
      if (rest === shown) return;
      const kept = new Map(rest.map((one) => [one.id, one]));
      setBubbles(paneId, mine.flatMap((one) => {
        if (one.route === null) return [one];
        const same = kept.get(one.id);
        if (same === undefined) {
          dispose(one.attachments);
          return [];
        }
        return same.conversation === one.route.conversation ? [one] : [{ ...one, route: { ...one.route, conversation: same.conversation } }];
      }));
    },
    clear(paneId) {
      if (!busy(draft(paneId))) empty(paneId);
    },
    move(from, to) {
      const source = draft(from);
      const target = draft(to);
      if (from === to || busy(source) || busy(target)) return false;
      if (!source.text && !source.attachments.length) return false;
      // A preparation that ends later writes to the Draft it started in.
      if (source.attachments.some((item) => item.phase === 'preparing')) return false;
      drafts.delete(from);
      setInput(to, merged(inputOf(target), inputOf(source)), { message: undefined });
      return true;
    },
    cancel(paneId) { sends.get(paneId)?.controller.abort(); },
    interrupt() { for (const { controller } of sends.values()) controller.abort(); },
    detach() {
      composer.interrupt();
      for (const [paneId, list] of [...bubbles]) {
        // A Send that still uploads has not reached a Lane: the interrupt hands it back.
        const lost = list.filter((one) => one.at === 'pending' && one.lane.kind === 'paste' && one.took === null && sends.get(paneId)?.id !== one.id);
        for (const one of lost) dispose(one.attachments);
        if (lost.length > 0) setBubbles(paneId, list.filter((one) => !lost.includes(one)));
      }
    },
  };
  return composer;
}
