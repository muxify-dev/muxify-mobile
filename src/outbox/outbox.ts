import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { systemClock, type Clock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { DEADLINE_MS, WriteChannelEnded } from '@/ssh/host-call';
import { HostServerError } from '@/ssh/host-server';
import { WriteOutcomeUnknown } from '@/topics/request';
import type { Host } from '@/storage/records';
import type { OutboxToken } from '@/tmux/commands';
import type { KeyPress } from '@/tmux/key-press';

import type { Change, EntryId, EntryState, KeysChange, SayChange, VerbChange, WriteChange } from './entry';
import {
  confirmedKey,
  keyRule,
  messageFates,
  newLane,
  noticeOf,
  pendingKeys,
  type Batch,
  type DeliverResult,
  type Effect,
  type InputNotice,
  type Key,
  type Lane,
  type LaneEvent,
  type MessageFate,
  type MessageId,
  type Seq,
  type Typed,
} from './key-lane';
import {
  describeVerb,
  IDLE,
  verbRule,
  type Guard,
  type GuardEffect,
  type GuardEvent,
  type Op,
  type SentVerb,
  type Verb,
  type VerbAnswer,
  type VerbFate,
  type VerbServer,
} from './verb-lane';
import { QUEUED, sayRule, type SayEntry, type SayEvent } from './say-lane';
import { FIRST_SEND, writeRule, type WriteEffect, type WriteEntry } from './write-lane';

/** The Connection as the key Lanes need it. Each call rejects only when the Connection ends. */
export interface KeyLink {
  deliver(paneId: string, batch: Batch, token: OutboxToken): Promise<DeliverResult>;
  readMark(paneId: string, token: OutboxToken): Promise<DeliverResult>;
  /** Answers with the Pane's mark after the burn. */
  burn(paneId: string, seq: Seq, token: OutboxToken): Promise<DeliverResult>;
}

/** The Connection as the verb Lane needs it. Each call rejects only when the Connection ends. */
export interface VerbLink {
  verbServer(): Promise<VerbServer>;
  runVerb(sent: SentVerb, token: OutboxToken): Promise<VerbAnswer>;
  readOp(session: string, token: OutboxToken): Promise<VerbAnswer>;
}

/** The Connection as the Lanes of an Attach need it: one link for the keys and the verbs. */
export type OutboxLink = KeyLink & VerbLink;

/** The way into one Pane, which is all a Pane view knows of the Outbox. */
export interface PaneInput {
  /** `gesture`: the bytes come from a scroll or a tap, and are not sent after a break. */
  type(bytes: Uint8Array, gesture?: boolean): void;
  press(key: string | KeyPress): void;
  /** `message`: a Composer Send, which presses Enter after it. */
  paste(text: string, message: MessageId | null): void;
  /** `C-l`, and then the Scrollback goes. */
  clear(): void;
}

/**
 * The Lanes of one Attach: the key Lane of each Pane and the verb Lane of the
 * Session, for as long as the Attach lives.
 *
 * They outlive each Connection, which is the point: a key that was typed, or a
 * split that was tapped, is here until tmux confirms it or the user has seen
 * what became of it. The rules are in `key-lane.ts` and `verb-lane.ts`. This
 * part runs what a Lane asks for on the Connection in force, and drops an
 * answer that comes from a Connection that ended.
 */
export interface Lanes {
  /** Puts a Change into its Lane. `view` and `onChange` follow the Entry it makes. */
  put(change: KeysChange | VerbChange): EntryId;
  view(id: EntryId): EntryState;
  onChange(id: EntryId, listener: (state: EntryState) => void): () => void;
  /** Makes the Pane's Lane if it has none. While connected, that reads the Pane's mark. */
  keys(paneId: string): PaneInput;
  /**
   * Split or New Window, sent one time across a break. Ends when tmux confirms
   * the verb, or when the Connection breaks first: the Lane then keeps it for
   * the next Connection. Rejects when tmux refuses it. With no Connection it
   * does nothing.
   *
   * `onFate` hears how the verb ended, once, also when that is after the
   * promise: a verb kept through a break ends with the next Connection. It
   * says `dropped` for a verb that was never sent. Lanes that are closed say
   * nothing.
   *
   * A verb that tmux does not answer in `DEADLINE_MS.verb` is in doubt, never
   * failed: the promise ends as for a break, `onDoubt` hears it, and a late
   * answer still gives `onFate` its fate (R2).
   */
  runVerb(verb: Verb, session: string, onFate?: (fate: VerbFate) => void, onDoubt?: (reason: string) => void): Promise<void>;
  connected(link: OutboxLink): void;
  lost(): void;
  /**
   * Keys typed for a Pane that was never made, put behind the keys of the Pane
   * they were typed in. The user decides about them all: see the `verb-refused` reason.
   */
  park(paneId: string, keys: readonly Typed[]): void;
  /** Send on a held Lane. False when the Lane is not held. */
  release(paneId: string): boolean;
  /** Empties a held Lane and answers with its keys. Move to Composer and Discard. */
  take(paneId: string): Key[];
  /** Removes a discarded notice. */
  dismiss(paneId: string): void;
  /** Ends the Lanes. Answers how many keys they still had, which are discarded. */
  close(): number;
}

export interface LanesOptions {
  now: () => number;
  /** For the verb Deadline. The system clock when absent. */
  clock?: Clock;
  /** How old a key can be and still go to its Pane without a question. */
  ttlMs: number;
  /** Every notice, in the order the Panes got a Lane, each time the notices change. */
  onNotices: (notices: InputNotice[]) => void;
  /** A Composer message left its Lane. */
  onMessage: (paneId: string, id: MessageId, fate: MessageFate) => void;
  /** tmux confirmed a clear of the Pane. */
  onCleared: (paneId: string) => void;
  /** For the Log: Pane ids, counts and Seqs. Never the keys. */
  say: (line: string) => void;
  /** For the Log, about verbs. */
  sayVerb: (line: string) => void;
  /** A verb sent again after a break that tmux refused. No tap waits for it. */
  onRefused: (error: string) => void;
}

/**
 * The most typed bytes in one line. Measured on tmux 3.8: a line with 8000
 * bytes ran and one with 16000 was `yacc stack overflow`.
 */
const MAX_BATCH_BYTES = 2048;

export function newOutboxToken(): OutboxToken {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0') as OutboxToken;
}

/** What an Entry's state is, and who hears it change. */
function createEntries() {
  const states = new Map<EntryId, EntryState>();
  const listeners = new Map<EntryId, Set<(state: EntryState) => void>>();
  return {
    set(id: EntryId, state: EntryState): void {
      states.set(id, state);
      for (const listener of [...(listeners.get(id) ?? [])]) listener(state);
    },
    get: (id: EntryId): EntryState | undefined => states.get(id),
    listen(id: EntryId, listener: (state: EntryState) => void): () => void {
      const set = listeners.get(id) ?? new Set();
      listeners.set(id, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    clear(): void {
      states.clear();
      listeners.clear();
    },
  };
}

export function createLanes(options: LanesOptions): Lanes {
  const { say } = options;
  const token = newOutboxToken();
  const lanes = new Map<string, Lane>();
  let link: OutboxLink | null = null;
  /** Which Connection an answer belongs to. An answer from an earlier one is not news. */
  let epoch = 0;
  let nextSeq = 1;
  let published = '[]';
  let closed = false;
  const entries = createEntries();
  /** Who hears a Pane's key Lane change what it says of its entries: held, or waiting. */
  const paneListeners = new Map<string, Set<(state: EntryState) => void>>();
  let entryCount = 0;
  const newId = (kind: string) => `${kind}:${(entryCount += 1)}` as EntryId;

  function publish(): void {
    const notices = [...lanes.values()].flatMap((lane) => noticeOf(lane) ?? []);
    const next = JSON.stringify(notices);
    if (next === published) return;
    published = next;
    options.onNotices(notices);
  }

  function apply(paneId: string, event: LaneEvent): void {
    const before = lanes.get(paneId);
    if (closed || !before) return;
    const next = keyRule.step(before, event, {
      now: options.now(),
      ttlMs: options.ttlMs,
      maxBatchBytes: MAX_BATCH_BYTES,
      nextSeq,
    });
    const after = next.state;
    if (after.unconfirmed?.seq === nextSeq) nextSeq += 1;
    lanes.set(paneId, after);
    note(before, after);
    for (const effect of next.effects) run(paneId, effect as Effect);
    publish();
    for (const { id, fate } of messageFates(before, after)) options.onMessage(paneId, id, fate);
    const seen = keyRule.view(after, '' as EntryId);
    if (JSON.stringify(seen) !== JSON.stringify(keyRule.view(before, '' as EntryId))) {
      for (const listener of [...(paneListeners.get(paneId) ?? [])]) listener(seen);
    }
    if (confirmedKey(before, after)?.kind === 'clear') options.onCleared(paneId);
  }

  function note(before: Lane, after: Lane): void {
    const count = pendingKeys(after).length;
    if (after.phase.kind === 'held' && before.phase.kind !== 'held') {
      say(`${after.paneId} holds ${count} keys for the user: ${after.phase.reasons.join(', ')}`);
    }
    if (after.dropped && after.dropped !== before.dropped) {
      say(`${after.paneId} discarded ${after.dropped.keys.length} keys: ${after.dropped.reason}`);
    }
    if (after.phase.kind === 'live' && before.phase.kind === 'checking' && before.phase.crossed && count > 0) {
      say(`${after.paneId} sends ${count} keys from before this Connection`);
    }
  }

  function run(paneId: string, effect: Effect): void {
    if (effect.kind === 'gestures-dropped') {
      say(`${paneId} dropped ${effect.count} scroll or tap events`);
      return;
    }
    const current = link;
    if (!current) return;
    const mine = epoch;
    if (effect.kind === 'burn') {
      // A burn that fails stays owed on the Lane, and the next Connection writes it again.
      current.burn(paneId, effect.seq, token).then(
        (result) => {
          if (mine === epoch) apply(paneId, { kind: 'burned', result });
        },
        () => {},
      );
      return;
    }
    const asked = effect.kind === 'deliver' ? current.deliver(paneId, effect.batch, token) : current.readMark(paneId, token);
    asked.then(
      (result) => {
        if (mine === epoch) apply(paneId, { kind: 'answered', result });
      },
      (error: unknown) => {
        // The Attach says `lost` before a Connection's commands fail. A failure
        // in the same epoch is thus not a break, and the key must not be stuck.
        if (mine === epoch) apply(paneId, { kind: 'answered', result: { refused: describeError(error) } });
      },
    );
  }

  function everyLane(event: LaneEvent): void {
    for (const paneId of [...lanes.keys()]) apply(paneId, event);
  }

  function ensure(paneId: string): void {
    if (closed || lanes.has(paneId)) return;
    lanes.set(paneId, newLane(paneId, link !== null));
    if (link) run(paneId, { kind: 'read' });
  }

  // The verb Lane: one unconfirmed verb at a time, whatever the Session.
  let guard: Guard = IDLE;
  const taps = new Map<Op, { resolve: () => void; reject: (error: Error) => void }>();
  /** Who hears how each sent verb ends. It outlives the tap's promise, which a break can end early. */
  const fates = new Map<Op, (fate: VerbFate) => void>();
  /** Who hears that a sent verb passed its Deadline, which is not an end. */
  const doubts = new Map<Op, (reason: string) => void>();
  /** The Deadline of each verb line that is out. */
  const deadlines = new Map<Op, unknown>();
  const clock = options.clock ?? systemClock;
  const stopDeadline = (op: Op): void => {
    clock.cancel(deadlines.get(op) ?? null);
    deadlines.delete(op);
  };
  const wake: (() => void)[] = [];
  /** Taps run one after another: the Lane has one unconfirmed verb at a time. */
  let queue: Promise<unknown> = Promise.resolve();

  function applyVerb(event: GuardEvent): void {
    if (closed) return;
    const next = verbRule.step(guard, event, { now: options.now(), ttlMs: options.ttlMs, maxBatchBytes: MAX_BATCH_BYTES, nextSeq });
    guard = next.state;
    for (const effect of next.effects) runVerbEffect(effect as GuardEffect);
    for (const resolve of wake.splice(0)) resolve();
  }

  function runVerbEffect(effect: GuardEffect): void {
    if (effect.kind === 'say') {
      options.sayVerb(effect.line);
      return;
    }
    if (effect.kind === 'doubt') {
      doubts.get(effect.op)?.(effect.reason);
      return;
    }
    if (effect.kind === 'settled') {
      stopDeadline(effect.op);
      const tap = taps.get(effect.op);
      taps.delete(effect.op);
      const { outcome } = effect;
      if (outcome.kind === 'refused') {
        if (tap) tap.reject(new Error(outcome.error));
        else options.onRefused(outcome.error);
      } else {
        tap?.resolve();
      }
      if (outcome.kind !== 'waits') {
        const hear = fates.get(effect.op);
        fates.delete(effect.op);
        doubts.delete(effect.op);
        hear?.(outcome);
      }
      return;
    }
    const current = link;
    if (!current) return;
    const mine = epoch;
    if (effect.kind === 'send') {
      stopDeadline(effect.sent.op);
      deadlines.set(
        effect.sent.op,
        clock.after(DEADLINE_MS.verb, () => {
          if (mine === epoch) applyVerb({ kind: 'deadline', op: effect.sent.op });
        }),
      );
    }
    const asked = effect.kind === 'send' ? current.runVerb(effect.sent, token) : current.readOp(effect.sent.session, token);
    asked.then(
      (answer) => {
        if (mine === epoch) applyVerb({ kind: 'answered', answer });
      },
      (error: unknown) => {
        // `lost` comes before a Connection's commands fail, so a failure in
        // the same epoch is not a break.
        if (mine === epoch) applyVerb({ kind: 'answered', answer: { kind: 'failed', error: describeError(error) } });
      },
    );
  }

  async function runOne(
    verb: Verb,
    session: string,
    onFate?: (fate: VerbFate) => void,
    onDoubt?: (reason: string) => void,
  ): Promise<void> {
    const drop = (reason: string) => {
      if (closed) return;
      options.sayVerb(`${describeVerb(verb)} in ${session} dropped: ${reason}`);
      onFate?.({ kind: 'dropped', reason });
    };
    // A verb kept from a lost Connection goes first.
    while (guard.phase.kind !== 'idle') {
      if (!link || closed) return drop('the Connection broke before it was sent');
      await new Promise<void>((resolve) => wake.push(resolve));
    }
    const current = link;
    if (!current || closed) return drop('there was no Connection');
    const mine = epoch;
    const server = await current.verbServer();
    if (mine !== epoch) return drop('the Connection broke before it was sent');
    if (closed) return;
    if (guard.phase.kind !== 'idle') return drop('another verb was waiting for tmux');
    const done = new Promise<void>((resolve, reject) => taps.set(guard.nextOp, { resolve, reject }));
    if (onFate) fates.set(guard.nextOp, onFate);
    if (onDoubt) doubts.set(guard.nextOp, onDoubt);
    applyVerb({ kind: 'tapped', verb, session, ...server });
    return done;
  }

  function runVerb(
    verb: Verb,
    session: string,
    onFate?: (fate: VerbFate) => void,
    onDoubt?: (reason: string) => void,
  ): Promise<void> {
    const turn = queue.then(() => runOne(verb, session, onFate, onDoubt));
    queue = turn.catch(() => {});
    return turn;
  }

  const paneOfKeysEntry = (id: EntryId) => id.split(':')[1] ?? '';

  return {
    put(change) {
      if (change.kind === 'verb') {
        const id = newId('verb');
        entries.set(id, { kind: 'waiting' });
        runVerb(change.verb, change.target.session, (fate) => {
          entries.set(
            id,
            fate.kind === 'made'
              ? { kind: 'confirmed', answer: fate.paneId }
              : fate.kind === 'refused'
                ? { kind: 'refused', reason: fate.error }
                : { kind: 'dropped', reason: fate.reason },
          );
        }, (reason) => entries.set(id, { kind: 'in-doubt', reason })).catch(() => {});
        return id;
      }
      const { pane } = change.target;
      ensure(pane);
      apply(pane, { kind: 'typed', key: change.key });
      return `keys:${pane}:${(entryCount += 1)}` as EntryId;
    },

    view(id) {
      if (id.startsWith('keys:')) {
        const lane = lanes.get(paneOfKeysEntry(id));
        return lane ? keyRule.view(lane, id) : { kind: 'dropped', reason: 'the Lane is closed' };
      }
      return entries.get(id) ?? { kind: 'dropped', reason: 'no such Entry' };
    },

    onChange(id, listener) {
      if (!id.startsWith('keys:')) return entries.listen(id, listener);
      const pane = paneOfKeysEntry(id);
      const set = paneListeners.get(pane) ?? new Set();
      paneListeners.set(pane, set);
      set.add(listener);
      return () => set.delete(listener);
    },

    keys(paneId: string): PaneInput {
      ensure(paneId);
      const typed = (key: Key) => apply(paneId, { kind: 'typed', key });
      return {
        type: (bytes, gesture = false) => {
          if (bytes.length > 0) typed({ kind: 'text', bytes: Array.from(bytes), gesture });
        },
        press: (key) => typed({ kind: 'key', key }),
        paste: (text, message) => {
          if (text.length > 0) typed({ kind: 'paste', text, message });
        },
        clear: () => typed({ kind: 'clear' }),
      };
    },

    runVerb,

    connected(next: OutboxLink): void {
      if (closed) return;
      link = next;
      epoch += 1;
      everyLane({ kind: 'connected' });
      applyVerb({ kind: 'connected' });
    },

    lost(): void {
      if (closed || link === null) return;
      link = null;
      epoch += 1;
      everyLane({ kind: 'lost' });
      applyVerb({ kind: 'lost' });
    },

    park(paneId: string, keys: readonly Typed[]): void {
      ensure(paneId);
      apply(paneId, { kind: 'parked', keys });
    },

    release(paneId: string): boolean {
      if (closed || lanes.get(paneId)?.phase.kind !== 'held') return false;
      apply(paneId, { kind: 'released' });
      return true;
    },

    take(paneId: string): Key[] {
      const lane = lanes.get(paneId);
      if (closed || lane?.phase.kind !== 'held') return [];
      const keys = pendingKeys(lane);
      say(`${paneId} gave its ${keys.length} held keys back to the user`);
      apply(paneId, { kind: 'taken' });
      return keys;
    },

    dismiss: (paneId) => apply(paneId, { kind: 'dismissed' }),

    close(): number {
      if (closed) return 0;
      closed = true;
      link = null;
      epoch += 1;
      let count = 0;
      for (const lane of lanes.values()) count += pendingKeys(lane).length;
      lanes.clear();
      for (const tap of taps.values()) tap.resolve();
      taps.clear();
      fates.clear();
      doubts.clear();
      for (const op of [...deadlines.keys()]) stopDeadline(op);
      entries.clear();
      paneListeners.clear();
      for (const resolve of wake.splice(0)) resolve();
      return count;
    },
  };
}

/**
 * One Outbox for each Host (ADR 0098). It holds the write Lane and the say
 * Lanes of the Host, and the Lanes of each Attach to it.
 */
export interface Outbox {
  /**
   * Puts a Host Write into the write Lane, or a Say into the say Lane of its
   * conversation. Each goes through the Host door, and goes again one time with
   * the same Request id when its channel ends.
   */
  put(change: WriteChange | SayChange): EntryId;
  /**
   * `put`, and the answer of the Host: what its Host Server answered, or what
   * the Host door threw, or `WriteOutcomeUnknown` when the second send got no
   * answer either.
   */
  send(change: WriteChange | SayChange): Promise<unknown>;
  view(id: EntryId): EntryState;
  onChange(id: EntryId, listener: (state: EntryState) => void): () => void;
  /** The Lanes of an Attach to this Host. They close with it, and the Outbox stays. */
  attach(options: LanesOptions): Lanes;
}

const say = speakingAs(deviceLog(), 'topic');

/** Which Request a change holds: the id inside a Host Write's one case, or a Say's own. */
function requestOf(change: WriteChange | SayChange): string {
  if (change.kind === 'say') return change.say.request;
  const [first] = Object.values(change.write);
  return String(first?.request ?? '');
}

/** An Outbox whose Host record can be renewed. */
interface HostOutbox extends Outbox {
  refresh(host: Host): void;
}

export function createOutbox(host: Host, clock: Clock = systemClock): HostOutbox {
  const entries = createEntries();
  let current = host;
  /** The end of the newest Say of each conversation: the next Say of it waits for this. */
  const tails = new Map<string, Promise<unknown>>();
  /**
   * While an Attach's link is lost, a Say waits here, in its Lane, and goes when a try works (R10).
   * Null while the link is up, or no Attach has lost one. An Attach that ends opens it too: the Say then goes by itself.
   */
  let linkOpens: Promise<void> | null = null;
  let openLink = () => {};
  const shutLink = () => {
    if (linkOpens !== null) return;
    linkOpens = new Promise<void>((resolve) => {
      openLink = () => {
        linkOpens = null;
        resolve();
      };
    });
  };

  function start(change: WriteChange | SayChange): { id: EntryId; done: Promise<unknown> } {
    const id = `${change.kind}:${requestOf(change)}` as EntryId;
    // Both sends go to the Host record that the caller gave when it put the change.
    const host = current;
    const rule = change.kind === 'say' ? sayRule : writeRule;
    const turn = change.kind === 'say' ? (tails.get(change.target) ?? null) : null;
    const link = change.kind === 'say' ? linkOpens : null;
    const after = turn === null && link === null ? null : Promise.all([turn, link]);
    entries.set(id, after === null ? { kind: 'sent', at: clock.now(), tries: 1 } : { kind: 'waiting' });
    const done = new Promise<unknown>((resolve, reject) => {
      let entry: SayEntry = after === null ? FIRST_SEND : QUEUED;
      const feed = (event: SayEvent): void => {
        const resent = entry.phase === 'sending' && entry.tries === 2;
        const next = (rule as typeof sayRule).step(entry, event, { now: clock.now(), ttlMs: 0, maxBatchBytes: 0, nextSeq: 0 });
        entry = next.state;
        const seen = rule.view(entry as WriteEntry, id);
        // The rule keeps no clock, so the runtime stamps the time of a send.
        entries.set(id, seen.kind === 'sent' ? { ...seen, at: clock.now() } : seen);
        for (const effect of next.effects as WriteEffect[]) {
          if (effect.kind === 'send') {
            if (effect.again) say(`${host.displayName}: the Host Server ended before it answered a ${change.kind}; sending the same Request to the next one`);
            send(effect.again);
          } else if (effect.end.kind === 'answered') resolve(effect.end.value);
          else if (effect.end.kind === 'thrown') reject(effect.end.error);
          else reject(new WriteOutcomeUnknown(resent, effect.end.cause));
        }
      };
      const send = (again: boolean): void => {
        const sending = again ? undefined : change.sending;
        const call = change.kind === 'say' ? change.via.say(host, change.say, sending) : change.via.write(host, change.write, sending);
        void call.then((end) => {
          if (end.kind === 'answered') return feed({ kind: 'answered', value: end.answer });
          if (end.kind === 'failed') {
            return feed(end.cause instanceof WriteChannelEnded ? { kind: 'channel-ended' } : { kind: 'failed', error: end.cause });
          }
          feed({ kind: 'deadline' });
          // A late answer still applies: the Entry moves on from in doubt, though the caller has its unsure end.
          void end.late.then((later) => {
            if (later.kind === 'answered') feed({ kind: 'answered', value: later.answer });
            else if (later.cause instanceof HostServerError && later.cause.code !== 'unavailable') feed({ kind: 'failed', error: later.cause });
          });
        });
      };
      if (after === null) send(false);
      else void after.then(() => feed({ kind: 'turn' }));
    });
    if (change.kind === 'say') {
      // The next Say of the conversation goes when this one ends, however it ends.
      const ended = done.then(() => {}, () => {});
      tails.set(change.target, ended);
      void ended.then(() => {
        if (tails.get(change.target) === ended) tails.delete(change.target);
      });
    }
    return { id, done };
  }

  return {
    put(change) {
      const { id, done } = start(change);
      done.catch(() => {});
      return id;
    },
    send: (change) => start(change).done,
    view: (id) => entries.get(id) ?? { kind: 'dropped', reason: 'no such Entry' },
    onChange: (id, listener) => entries.listen(id, listener),
    attach: (options) => {
      const lanes = createLanes(options);
      return {
        ...lanes,
        connected: (next) => {
          lanes.connected(next);
          openLink();
        },
        lost: () => {
          lanes.lost();
          shutLink();
        },
        close: () => {
          openLink();
          return lanes.close();
        },
      };
    },
    refresh: (next) => {
      current = next;
    },
  };
}

const outboxes = new Map<string, HostOutbox>();

/**
 * The Outbox of a Host. It lives as long as the app, so a write that outlives
 * its screen is still in its Lane. A write goes to the Host record that its
 * caller gave, as both of its sends did before the Outbox.
 */
export function outboxOf(host: Host): Outbox {
  let outbox = outboxes.get(host.id);
  if (!outbox) {
    outbox = createOutbox(host);
    outboxes.set(host.id, outbox);
  }
  outbox.refresh(host);
  return outbox;
}
