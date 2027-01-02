import { LATE_RUN } from '@/domain/late-run';
import { deviceLog } from '@/diagnostics/device-log';
import { speakingAs } from '@/diagnostics/log';
import { systemClock, type Clock } from '@/lib/clock';
import { describeError } from '@/lib/describe-error';
import { DEADLINE_MS, WriteChannelEnded } from '@/ssh/host-call';
import { HostServerError } from '@/ssh/host-server';
import { WriteOutcomeUnknown } from '@/topics/request';
import type { Host } from '@/storage/records';
import type { OutboxToken } from '@/tmux/commands';
import type { Landing } from '@/tmux/key-bindings';
import type { KeyPress } from '@/tmux/key-press';

import { editPause, editRule, UNSENT, type EditEntry, type EditEvent } from './edit-lane';
import type { Change, EditChange, EntryId, EntryState, KeysChange, LinkEvent, SayChange, VerbChange, WriteChange } from './entry';
import {
  keyRule,
  newLane,
  noticesOf,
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
  IDLE,
  verbRule,
  type Guard,
  type GuardEffect,
  type GuardEvent,
  type VerbWatch,
  type SentVerb,
  type Verb,
  type VerbAnswer,
  type VerbFate,
  type VerbServer,
  type SplitHow,
} from './verb-lane';
import { QUEUED, sayRule, type SayEntry, type SayEvent } from './say-lane';
import { FIRST_SEND, writeRule, type WriteEffect, type WriteEntry } from './write-lane';

/** The Connection as the key Lanes need it. Each call rejects only when the Connection ends. */
export interface KeyLink {
  deliver(paneId: string, batch: Batch, token: OutboxToken): Promise<DeliverResult>;
  /** Runs the Batch of a binding. `landing` is where tmux's Client is after it, or null when tmux did not say. */
  bind(paneId: string, batch: Batch, token: OutboxToken): Promise<{ result: DeliverResult; landing: Landing | null }>;
  readMark(paneId: string, token: OutboxToken): Promise<DeliverResult>;
  /** Answers with the Pane's mark after the burn. */
  burn(paneId: string, seq: Seq, token: OutboxToken): Promise<DeliverResult>;
}

/** The Connection as the verb Lane needs it. Each call rejects only when the Connection ends. */
export interface VerbLink {
  verbServer(): Promise<VerbServer>;
  runVerb(sent: SentVerb, token: OutboxToken, how: SplitHow): Promise<VerbAnswer>;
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
  /** The keys of one tmux binding. `onBound` hears when it is over. */
  bind(keys: readonly string[]): void;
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
   * the next Connection. Rejects when tmux refuses it. A first send waits up to 30 seconds
   * from the tap. A sent verb can still get an answer after that.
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
  runVerb(verb: Verb, session: string, onFate?: (fate: VerbFate) => void, onDoubt?: (reason: string) => void, watch?: VerbWatch): Promise<void>;
  connected(link: OutboxLink): void;
  lost(): void;
  /** A failed split has no destination for the keys typed during it. */
  park(paneId: string, keys: readonly Typed[]): void;
  /** Send or take back the first held Composer message for this Pane. */
  release(paneId: string): boolean;
  take(paneId: string): string | null;
  /** Close the first loss or discard notice for this Pane. */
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
  /** The Pane's Lane has no binding in it any more: tmux ran it, or the Lane dropped it. */
  onBound?: (paneId: string, landing: Landing | null) => void;
  /** For the Log: Pane ids, counts and Seqs. Never the keys. */
  say: (line: string) => void;
  /** For the Log, about verbs. */
  sayVerb: (line: string) => void;
  /** A verb sent again after a break that tmux refused. No tap waits for it. */
  onRefused: (error: string) => void;
  /** How a split that is sent now is made. */
  split?: () => SplitHow;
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
  /** The Panes with a binding in the Lane, and where it landed once tmux said so. */
  const bound = new Map<string, Landing | null>();
  let entryCount = 0;
  const newId = (kind: string) => `${kind}:${(entryCount += 1)}` as EntryId;

  function publish(): void {
    const notices = [...lanes.values()].flatMap((lane) => noticesOf(lane));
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
    if (after.seq === nextSeq) nextSeq += 1;
    lanes.set(paneId, after);
    note(before, after);
    for (const effect of next.effects) run(paneId, effect);
    publish();
    for (const { id, fate } of next.fates) options.onMessage(paneId, id, fate);
    const seen = keyRule.view(after);
    if (JSON.stringify(seen) !== JSON.stringify(keyRule.view(before))) {
      for (const listener of [...(paneListeners.get(paneId) ?? [])]) listener(seen);
    }
    if (next.cleared) options.onCleared(paneId);
    if (after.pending === after.held.length && bound.has(paneId)) {
      const landing = bound.get(paneId) ?? null;
      bound.delete(paneId);
      options.onBound?.(paneId, landing);
    }
  }

  function note(before: Lane, after: Lane): void {
    if (after.held.length > before.held.length) say(`${after.paneId} holds a Composer message`);
    if (after.phase.kind === 'live' && before.phase.kind === 'checking' && before.phase.crossed && after.seq !== null) {
      say(`${after.paneId} resumes input after a break`);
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
    const asked = effect.kind === 'read' ? current.readMark(paneId, token)
      : effect.batch.key.kind !== 'binding' ? current.deliver(paneId, effect.batch, token)
        : current.bind(paneId, effect.batch, token).then(({ result, landing }) => {
          if (mine === epoch) bound.set(paneId, landing);
          return result;
        });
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
    lanes.set(paneId, newLane(paneId));
    if (link) apply(paneId, { kind: 'connected' });
  }

  // The verb Lane: one unconfirmed verb at a time, whatever the Session.
  let guard: Guard = IDLE;
  const clock = options.clock ?? systemClock;
  // Every tap keeps the server it was meant for. A new server can reuse a Session id.
  let server: Promise<VerbServer> | null = null;
  type Tap = {
    verb: Verb;
    session: string;
    epoch: number;
    tappedAt: number;
    server?: VerbServer;
    sent: boolean;
    released: boolean;
    deadline: unknown;
    limit: unknown;
    watch?: VerbWatch;
    cancel(): void;
    resolve(): void;
    reject(error: Error): void;
    onFate?: (fate: VerbFate) => void;
    onDoubt?: (reason: string) => void;
  };
  const queue: Tap[] = [];

  function forget(tap: Tap): void {
    clock.cancel(tap.deadline);
    clock.cancel(tap.limit);
    tap.watch?.signal.removeEventListener('abort', tap.cancel);
    queue.splice(queue.indexOf(tap), 1);
  }

  function startNext(): void {
    const tap = queue[0];
    if (closed || guard.phase.kind !== 'idle' || !tap?.server) return;
    const connected = link !== null && tap.epoch === epoch;
    applyVerb({ kind: 'tapped', verb: tap.verb, session: tap.session, ...tap.server, connected, tappedAt: tap.tappedAt });
    if (!connected && link && queue[0] === tap) applyVerb({ kind: 'connected' });
  }

  function applyVerb(event: GuardEvent): void {
    if (closed) return;
    const next = verbRule.step(guard, event, { now: options.now(), ttlMs: options.ttlMs, maxBatchBytes: MAX_BATCH_BYTES, nextSeq });
    guard = next.state;
    for (const effect of next.effects) runVerbEffect(effect as GuardEffect);
  }

  function runVerbEffect(effect: GuardEffect): void {
    if (effect.kind === 'say') {
      options.sayVerb(effect.line);
      return;
    }
    const tap = queue[0];
    if (effect.kind === 'doubt') {
      tap.onDoubt?.(effect.reason);
      return;
    }
    if (effect.kind === 'settled') {
      clock.cancel(tap.deadline);
      const { outcome } = effect;
      if (outcome.kind === 'refused' && tap.released && !tap.onFate) options.onRefused(outcome.error);
      if (outcome.kind === 'refused') tap.reject(new Error(outcome.error));
      else tap.resolve();
      if (outcome.kind === 'waits') { tap.released = true; return; }
      forget(tap);
      tap.onFate?.(outcome);
      startNext();
      return;
    }
    const current = link;
    if (!current) return;
    const mine = epoch;
    if (effect.kind === 'send') {
      tap.sent = true;
      tap.watch?.show('sending');
      clock.cancel(tap.deadline);
      tap.deadline = clock.after(DEADLINE_MS.verb, () => {
        if (mine === epoch && queue[0] === tap) applyVerb({ kind: 'deadline', op: effect.sent.op });
      });
    }
    const asked = effect.kind === 'send' ? current.runVerb(effect.sent, token, options.split?.() ?? { zoomed: false }) : current.readOp(effect.sent.session, token);
    // Expiry can release a waiting tap while its server check is still out.
    const answer = (value: VerbAnswer) => {
      if (mine === epoch && queue[0] === tap) applyVerb({ kind: 'answered', answer: value });
    };
    asked.then(answer, (error: unknown) => answer({ kind: 'failed', error: describeError(error) }));
  }

  function dropUnsent(tap: Tap, reason: string): void {
    if (tap.sent || !queue.includes(tap)) return;
    if (queue[0] === tap) guard = { ...guard, phase: { kind: 'idle' } };
    forget(tap);
    tap.resolve();
    tap.onFate?.({ kind: 'dropped', reason });
    startNext();
  }

  async function runVerb(
    verb: Verb,
    session: string,
    onFate?: (fate: VerbFate) => void,
    onDoubt?: (reason: string) => void,
    watch?: VerbWatch,
  ): Promise<void> {
    if (closed) return;
    return new Promise<void>((resolve, reject) => {
      const tap: Tap = {
        verb, session, epoch, tappedAt: options.now(), sent: false, released: false, deadline: null, limit: null,
        resolve, reject, onFate, onDoubt, watch, cancel: () => dropUnsent(tap, 'cancelled'),
      };
      queue.push(tap);
      if (watch?.signal.aborted) return tap.cancel();
      watch?.signal.addEventListener('abort', tap.cancel);
      if (!link || queue.length > 1) watch?.show('waiting');
      tap.limit = clock.after(LATE_RUN[verb.kind].ms, () => {
        if (tap.sent) watch?.show('unknown');
        else if (queue[0] === tap && guard.phase.kind !== 'idle') applyVerb({ kind: 'expired', op: guard.phase.sent.op });
        else dropUnsent(tap, 'tmux did not run it within 30 s');
      });
      if (!server) return dropUnsent(tap, 'the tmux server is unknown');
      void server.then((known) => {
        tap.server = known;
        startNext();
      });
    });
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
        return lane ? keyRule.view(lane) : { kind: 'dropped', reason: 'the Lane is closed' };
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
        bind: (keys) => {
          bound.set(paneId, null);
          typed({ kind: 'binding', keys });
        },
      };
    },

    runVerb,

    connected(next: OutboxLink): void {
      if (closed) return;
      link = next;
      server = next.verbServer().catch(() => ({ guarded: false, serverPid: null }));
      epoch += 1;
      everyLane({ kind: 'connected' });
      applyVerb({ kind: 'connected' });
    },

    lost(): void {
      if (closed || link === null) return;
      link = null;
      epoch += 1;
      for (const tap of queue) if (!tap.sent) tap.watch?.show('waiting');
      everyLane({ kind: 'lost' });
      applyVerb({ kind: 'lost' });
    },

    park(paneId: string, keys: readonly Typed[]): void {
      ensure(paneId);
      apply(paneId, { kind: 'parked', keys });
    },

    release(paneId: string): boolean {
      const lane = lanes.get(paneId);
      const message = lane?.held[0];
      if (closed || !message || lane?.phase.kind !== 'live') return false;
      apply(paneId, { kind: 'released', id: message.id });
      return true;
    },

    take(paneId: string): string | null {
      const message = lanes.get(paneId)?.held[0];
      if (closed || !message) return null;
      apply(paneId, { kind: 'taken', id: message.id });
      return message.text;
    },

    dismiss: (paneId) => apply(paneId, { kind: 'dismissed' }),

    close(): number {
      if (closed) return 0;
      closed = true;
      link = null;
      epoch += 1;
      let count = 0;
      for (const lane of lanes.values()) count += lane.pending;
      lanes.clear();
      for (const tap of [...queue]) {
        forget(tap);
        tap.resolve();
      }
      entries.clear();
      paneListeners.clear();
      return count;
    },
  };
}

/**
 * One Outbox for each Host (ADR 0098). It holds the write Lane, the say Lanes
 * and the edit Lanes of the Host, and the Lanes of each Attach to it.
 */
export interface Outbox {
  /**
   * Puts a Host Write into the write Lane, or a Say into the say Lane of its
   * conversation. Each goes through the Host door, and goes again one time with
   * the same Request id when its channel ends. An edit of Browser Tabs goes
   * into the edit Lane of its Window, and goes again until the Host answers it.
   */
  put(change: WriteChange | SayChange | EditChange): EntryId;
  /**
   * `put`, and the answer of the Host: what its Host Server answered, or what
   * the Host door threw, or `WriteOutcomeUnknown` when the second send got no
   * answer either. An edit of Browser Tabs has only the first two ends.
   */
  send(change: WriteChange | SayChange | EditChange): Promise<unknown>;
  view(id: EntryId): EntryState;
  onChange(id: EntryId, listener: (state: EntryState) => void): () => void;
  /** The Lanes of an Attach to this Host. They close with it, and the Outbox stays. */
  attach(options: LanesOptions): Lanes;
}

const say = speakingAs(deviceLog(), 'topic');

/** Which Request a change holds: the id inside a Host Write's one case, or a Say's own. */
function requestOf(change: WriteChange | SayChange | EditChange): string {
  if (change.kind === 'say') return change.say.request;
  const [first] = Object.values(change.write);
  return String(first?.request ?? '');
}

/** An edit in the Lane of its Window. Only the first of a Lane gets a turn. */
interface QueuedEdit {
  readonly id: EntryId;
  readonly change: EditChange;
  readonly settle: { resolve(answer: unknown): void; reject(error: Error): void };
  entry: EditEntry;
  timer: unknown;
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

  const editLanes = new Map<string, QueuedEdit[]>();

  function feedEdit(edit: QueuedEdit, event: EditEvent | LinkEvent): void {
    const next = editRule.step(edit.entry, event, { now: clock.now(), ttlMs: 0, maxBatchBytes: 0, nextSeq: 0 });
    edit.entry = next.state;
    const seen = editRule.view(edit.entry, edit.id);
    entries.set(edit.id, seen.kind === 'sent' ? { ...seen, at: clock.now() } : seen);
    for (const effect of next.effects) {
      if (effect.kind === 'send') sendEdit(edit);
      else if (effect.kind === 'wait') {
        const pause = editPause(effect.tries);
        if (pause !== null) edit.timer = clock.after(pause, () => turnEdit(edit));
      } else if (edit.entry.phase === 'ended') {
        const { end } = edit.entry;
        const lane = editLanes.get(edit.change.target)!;
        lane.shift();
        if (lane[0]) turnEdit(lane[0]);
        else editLanes.delete(edit.change.target);
        if (end.kind === 'answered') edit.settle.resolve(end.value);
        else edit.settle.reject(end.error);
      }
    }
  }

  function turnEdit(edit: QueuedEdit): void {
    clock.cancel(edit.timer);
    edit.timer = null;
    if (linkOpens === null) feedEdit(edit, { kind: 'connected' });
  }

  /** A link came back, or no Attach waits for one: the first edit of each Window goes now. */
  function turnEdits(): void {
    for (const [first] of [...editLanes.values()]) if (first) turnEdit(first);
  }

  /** An edit can wait for long, so each send goes to the Host as its record is now. */
  function sendEdit(edit: QueuedEdit): void {
    void edit.change.via.write(current, edit.change.write).then((end) => {
      if (end.kind === 'answered') return feedEdit(edit, { kind: 'answered', value: end.answer });
      if (end.kind === 'failed' && end.cause instanceof HostServerError && end.cause.code !== 'unavailable') {
        return feedEdit(edit, { kind: 'refused', error: end.cause });
      }
      say(`${host.displayName}: no answer to an edit of the Browser Tabs of ${edit.change.target}: ${end.reason}`);
      feedEdit(edit, { kind: 'channel-ended' });
    });
  }

  function startEdit(change: EditChange): { id: EntryId; done: Promise<unknown> } {
    const id = `edit-tabs:${requestOf(change)}` as EntryId;
    const done = new Promise<unknown>((resolve, reject) => {
      const edit: QueuedEdit = { id, change, settle: { resolve, reject }, entry: UNSENT, timer: null };
      entries.set(id, { kind: 'waiting' });
      const lane = editLanes.get(change.target);
      if (lane) lane.push(edit);
      else {
        editLanes.set(change.target, [edit]);
        turnEdit(edit);
      }
    });
    return { id, done };
  }

  function start(change: WriteChange | SayChange | EditChange): { id: EntryId; done: Promise<unknown> } {
    if (change.kind === 'edit-tabs') return startEdit(change);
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
          turnEdits();
        },
        lost: () => {
          lanes.lost();
          shutLink();
        },
        close: () => {
          openLink();
          turnEdits();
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
