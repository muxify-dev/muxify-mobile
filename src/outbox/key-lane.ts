import { createPaneKeys, type PaneKeys } from '@/tmux/native-control';
import type { KeyPress } from '@/tmux/key-press';

import type { LaneContext, LaneRule } from './entry';

/**
 * The number of a Batch. One count for the whole Outbox, which only grows.
 *
 * A Pane keeps the highest Seq it took, and a respawned Pane keeps it too. So
 * a number is never used twice: an old number on a Pane then never covers
 * keys that it did not get.
 */
export type Seq = number & { readonly __brand: 'Seq' };

/** Names one Composer Send, so the Composer learns what became of it. */
export type MessageId = string & { readonly __brand: 'MessageId' };

/**
 * One thing on its way into a Pane. Text is bytes; a key is a name that tmux
 * encodes for the program. A paste goes in through a tmux buffer, which keeps
 * its newlines and brackets it for a program that asks; it is one Batch,
 * whatever its size. A clear is `C-l` and then the Scrollback dropped, as one
 * Batch, so it keeps its place among the keys and runs one time.
 */
export type Key =
  | {
      readonly kind: 'text';
      readonly bytes: readonly number[];
      /** Bytes that a scroll or a tap made. They are sent while the Pane is live and never again. */
      readonly gesture: boolean;
    }
  | { readonly kind: 'key'; readonly key: string | KeyPress }
  | {
      readonly kind: 'paste';
      readonly text: string;
      /** A Composer Send, which presses Enter after the paste. Null for a plain paste. */
      readonly message: MessageId | null;
    }
  | { readonly kind: 'clear' }
  /**
   * The keys of one tmux binding, such as `C-b` and `c`, by tmux's names. tmux
   * looks them up in its key tables. One Batch, so that no key of another
   * Client comes between them, and never typed again after a break.
   */
  | { readonly kind: 'binding'; readonly keys: readonly string[] };

/** A Key that waits, with the time of its first byte. */
export type Typed = Key & { readonly typedAt: number };

/**
 * One Key that was written to a Connection under a Seq.
 *
 * It never changes after the first write. A second write, after a break,
 * carries the same Seq and the same Key, so tmux can refuse the copy.
 */
export interface Batch {
  readonly seq: Seq;
  readonly key: Key;
  readonly typedAt: number;
}

/** What tmux says about a Pane at one moment. */
export interface PaneMark {
  /** Changes when the tmux server starts again. */
  readonly serverPid: number;
  /** Changes when the Pane is another Pane with the same id, also after `respawn-pane`. */
  readonly panePid: number;
  readonly program: string;
  /** The highest Seq of this Outbox that the Pane took, or null for none. */
  readonly ack: Seq | null;
  /** The tmux server refuses a second write of a Seq that the Pane took. */
  readonly refusesCopies: boolean;
}

export type MarkRead = PaneMark | 'gone';

/** `refused`: tmux answered with an error that is not a missing Pane. */
export type DeliverResult = MarkRead | { readonly refused: string };

export type HoldReason =
  | 'risky-keys'
  | 'stale'
  | 'program-changed'
  /** The Pane's number went back, so the Outbox cannot say if the oldest key arrived. */
  | 'unsure-delivered'
  /** tmux never told this Outbox which Pane had the id before the break. */
  | 'unwitnessed'
  /** A paste written before the break, on a tmux that cannot refuse its late copy. */
  | 'unguarded'
  | 'refused'
  /** Typed for a new Pane that tmux never made: they wait here, on the Pane they were typed in. */
  | 'verb-refused';

export type DiscardReason = 'pane-gone' | 'server-restarted' | 'pane-replaced';

export type Phase =
  /** No Connection. Keys collect. */
  | { readonly kind: 'adrift' }
  /**
   * A Connection, and the Pane's mark is being read. Nothing is sent.
   * `crossed`: there are keys from before this Connection, which must be judged.
   */
  | { readonly kind: 'checking'; readonly crossed: boolean }
  /** Keys flow, one Batch at a time. */
  | { readonly kind: 'live' };

export type LaneEvent =
  | { readonly kind: 'typed'; readonly key: Key }
  | { readonly kind: 'connected' }
  | { readonly kind: 'lost' }
  /** The answer to a `deliver` or a `read` effect. */
  | { readonly kind: 'answered'; readonly result: DeliverResult }
  /** The answer to a `burn` effect. */
  | { readonly kind: 'burned'; readonly result: DeliverResult }
  | { readonly kind: 'parked'; readonly keys: readonly Typed[] }
  | { readonly kind: 'released' | 'taken'; readonly id: MessageId }
  | { readonly kind: 'dismissed' };

export type Effect =
  | { readonly kind: 'deliver'; readonly batch: Batch }
  | { readonly kind: 'read' }
  /**
   * Raise the Pane's number to this Seq without typing anything. A line that
   * a dead Connection wrote can still arrive, and it must not type keys that
   * the user took back.
   */
  | { readonly kind: 'burn'; readonly seq: Seq }
  | { readonly kind: 'gestures-dropped'; readonly count: number };

export type MessageFate =
  | { readonly kind: 'delivered' }
  /** The user chose Edit in Composer or Discard for this message. */
  | { readonly kind: 'taken' }
  | { readonly kind: 'discarded'; readonly reason: DiscardReason };

type Held = { id: MessageId; text: string; at: number; reason: HoldReason };
type Status = { phase: Phase; seq: Seq | null; pending: number; held: readonly Held[]; owed: number };
type Report =
  | Effect
  | { kind: 'cleared' }
  | { kind: 'keys'; count: number }
  | { kind: 'paste' }
  | ({ id: MessageId } & MessageFate);

type Loss = { kind: 'lost'; paneId: string; at: number; count: number; paste: boolean };
type Discarded = { kind: 'discarded'; paneId: string; at: number; reason: DiscardReason; preview: string; message: true };

export type InputNotice =
  | { kind: 'waiting'; paneId: string }
  | Loss
  | Discarded
  | { kind: 'held'; paneId: string; at: number; preview: string; message: true; reasons: HoldReason[] };

/** Swift owns pending input. Only Composer messages have a preview or a path back to a Draft. */
export interface Lane extends Status {
  readonly paneId: string;
  readonly stream: PaneKeys;
  readonly messages: ReadonlyMap<MessageId, string>;
  readonly notices: readonly (Loss | Discarded)[];
}

export function newLane(paneId: string): Lane {
  return {
    paneId, stream: createPaneKeys(), phase: { kind: 'adrift' }, seq: null, pending: 0,
    held: [], notices: [], messages: new Map(), owed: 0,
  };
}

function step(lane: Lane, event: LaneEvent, ctx: LaneContext) {
  let notices = [...lane.notices];
  const effects: Effect[] = [];
  const fates: { id: MessageId; fate: MessageFate }[] = [];
  let cleared = false;
  if (event.kind === 'dismissed') {
    return { state: { ...lane, notices: notices.slice(1) }, effects, fates, cleared };
  }
  const { paneId } = lane;
  const messages = new Map(lane.messages);
  const added = event.kind === 'typed' ? [event.key] : event.kind === 'parked' ? event.keys : [];
  for (const key of added) {
    if (key.kind === 'paste' && key.message !== null) messages.set(key.message, key.text);
  }
  const result = lane.stream.step(JSON.stringify({ paneId, event, ctx }));
  const { effects: reports, ...status } = JSON.parse(result) as Status & { effects: Report[] };
  for (const report of reports) {
    switch (report.kind) {
      case 'cleared':
        cleared = true;
        break;
      case 'keys':
      case 'paste': {
        const last = notices.at(-1);
        const loss: Loss = last?.kind === 'lost'
          ? { ...last, at: ctx.now }
          : { kind: 'lost', paneId, count: 0, paste: false, at: ctx.now };
        if (last?.kind === 'lost') notices.pop();
        if (report.kind === 'keys') loss.count += report.count;
        else loss.paste = true;
        notices.push(loss);
        break;
      }
      case 'discarded':
      case 'taken':
      case 'delivered': {
        const { id, ...fate } = report;
        if (report.kind === 'discarded') {
          notices.push({
            kind: 'discarded', paneId, at: ctx.now, reason: report.reason,
            preview: messagePreview(messages.get(id) ?? ''), message: true,
          });
        }
        messages.delete(id);
        fates.push({ id, fate });
        break;
      }
      default:
        effects.push(report);
    }
  }
  return { state: { ...lane, ...status, messages, notices }, effects, fates, cleared };
}

function messagePreview(text: string) {
  return text.replace(/\r\n?|\n/g, '⏎') + '⏎';
}

export function noticesOf(lane: Lane): InputNotice[] {
  const { paneId, held } = lane;
  const notices: InputNotice[] = [...lane.notices];
  const first = held[0];
  if (first) {
    notices.push({
      kind: 'held', paneId, at: first.at, preview: messagePreview(first.text),
      message: true, reasons: [first.reason],
    });
  } else if (lane.phase.kind !== 'live' && lane.pending > 0 && !notices.length) {
    notices.push({ kind: 'waiting', paneId });
  }
  return notices;
}

export const keyRule = {
  afterBreak: 'ask-first',
  step,
  view: (lane) => lane.held.length ? { kind: 'held', reasons: lane.held.map((message) => message.reason) } : { kind: 'waiting' },
} satisfies LaneRule<Lane, LaneEvent, Effect>;
